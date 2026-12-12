import { assemble } from "../shared/wire.js";
import { reconcile, same } from "../shared/merge.js";
import { validate } from "../shared/model.js";

export async function syncController({
  db,
  rows,
  apply,
  notify,
  dialog,
  el,
  exportJSON,
  ready,
}) {
  let link = await db.read("meta", "link"),
    timer,
    busy = false,
    controller,
    again = false,
    attempt = 0,
    problem,
    reconnectTimer,
    reconnects = 0,
    stream;
  const key = "wf-sync-token";
  let token = link ? sessionStorage.getItem(key + link.id) : "";
  let state = link ? (token ? "待检查" : "待解锁") : "仅本地";
  const online = () => navigator.onLine && !document.hidden;
  function status(label = state) {
    state = label;
    const b = document.querySelector("#sync");
    if (b instanceof HTMLElement) {
      b.textContent = label;
      b.title = "设备同步 · " + label;
      b.classList.toggle("error", !!problem || label === "同步失败");
    }
  }
  function check(rev) {
    if (!ready() || db.revision() !== rev)
      throw Object.assign(Error("编辑中，稍后再试"), { retry: true });
  }
  async function call(url, secret, body) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + secret,
      },
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify(body),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
    });
    if (!res.ok) {
      const msg = (await res.json().catch(() => null))?.error;
      throw Object.assign(
        Error(
          msg ||
            (res.status === 401 ? "请检查同步密钥" : "请求失败 " + res.status),
        ),
        {
          retry: res.status === 409 || res.status >= 500,
          auth: res.status === 401,
        },
      );
    }
    return res.json();
  }
  async function pull(config, secret, expected) {
    const parts = [];
    let offset = 0,
      rev = expected;
    do {
      const data = await call(config.url, secret, {
        action: "pull",
        id: config.id,
        cursor: config.cursor,
        rev,
        offset,
      });
      if (
        data.id !== config.id ||
        !Number.isSafeInteger(data.rev) ||
        data.rev < config.cursor ||
        (rev != null && rev !== data.rev)
      )
        throw Error("同步响应版本无效");
      rev = data.rev;
      parts.push(...data.parts);
      offset = data.next;
    } while (offset !== null);
    return { rev, delta: assemble(parts) };
  }
  function schedule(ms = 1000) {
    clearTimeout(timer);
    if (!link || !token || problem) return;
    if (!online()) {
      status(navigator.onLine ? "已暂停" : "离线");
      return;
    }
    timer = setTimeout(() => run(), ms);
  }
  function dirty() {
    if (!link) return;
    if (problem) {
      status("有冲突");
      return;
    }
    status(token ? "待同步" : "待解锁");
    attempt = 0;
    schedule();
  }
  async function mark(next, until) {
    await db.mark(link, next, until);
    link = next;
  }
  async function settle(ack) {
    const { until } = link.flight;
    if (ack !== null && ack !== link.cursor + 1) throw Error("回执序号不匹配");
    await mark(
      { ...link, cursor: ack ?? link.cursor, flight: null },
      ack ? until : 0,
    );
  }
  async function exchange() {
    if (link.flight)
      await settle(
        (
          await call(link.url, token, {
            action: "receipt",
            op: link.flight.op,
            id: link.id,
          })
        ).ack,
      );
    const result = await pull(link, token);
    let snap = await db.queue();
    if (!same(snap.link, link)) throw Error("其他页面已更改同步设置，请刷新");
    check(snap.rev);
    if (result.rev > link.cursor) {
      const plan = reconcile(rows(), snap.base, result.delta);
      if (plan.conflicts.length || plan.structural || !link.cursor) {
        problem = { ...result, plan, localRev: snap.rev };
        if (!link.cursor) plan.structural = true;
        status("有冲突");
        notify("同步已暂停，请点击「有冲突」查看两个版本");
        return;
      }
      const next = { ...link, cursor: result.rev };
      await apply(plan.updates, { link: next, base: plan.rebased }, snap);
      link = next;
      snap = await db.queue();
      check(snap.rev);
    }
    if (snap.base.size) {
      const entries = Array.from(snap.base.keys(), (id) => [
        id,
        rows().get(id) ?? null,
      ]);
      const flight = { op: crypto.randomUUID(), until: snap.rev };
      await mark({ ...link, flight });
      const reply = await call(link.url, token, {
        action: "push",
        cursor: link.cursor,
        id: link.id,
        op: flight.op,
        entries,
      });
      if (!reply.ack) throw Error("缺少写入回执");
      await settle(reply.ack);
    }
    if (!online()) {
      pause();
      return;
    }
    if (snap.rev !== db.revision()) {
      again = true;
      status("待同步");
    } else status("已同步");
    attempt = 0;
  }
  let error = "";
  async function run() {
    if (!link || !token || problem || !online()) return;
    if (busy) {
      again = true;
      return;
    }
    if (!ready()) {
      status("待同步");
      return;
    }
    clearTimeout(timer);
    busy = true;
    controller = new AbortController();
    status("同步中…");
    try {
      await exchange();
      error = "";
      watch();
    } catch (e) {
      if (!online() || controller.signal.aborted)
        status(navigator.onLine ? "已暂停" : "离线");
      else {
        error = e.message;
        if (e.auth) {
          token = "";
          sessionStorage.removeItem(key + link.id);
          stopStream();
        }
        const retry =
          (e.retry || e instanceof TypeError || e.name === "TimeoutError") &&
          attempt < 4;
        status(e.auth ? "待解锁" : retry ? "等待重试" : "同步失败");
        if (retry) schedule(1500 * 2 ** attempt++);
      }
    } finally {
      busy = false;
      if (again) {
        again = false;
        schedule(200);
      }
    }
  }
  function stopStream() {
    clearTimeout(reconnectTimer);
    reconnects = 0;
    stream?.abort();
    stream = null;
  }
  async function watch() {
    if (stream || !online() || !link || !token || !link.live) return;
    clearTimeout(reconnectTimer);
    const watcher = new AbortController();
    stream = watcher;
    try {
      const response = await fetch(link.url, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "watch", cursor: link.cursor }),
        signal: watcher.signal,
        redirect: "error",
      });
      if (!response.ok) return;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value.length && online()) {
          reconnects = 0;
          schedule(250);
        }
      }
    } catch {
    } finally {
      if (stream === watcher) {
        stream = null;
        // The server compares the cursor at subscription time, catching
        // edits made while the previous notification stream was down.
        if (online() && !problem && reconnects < 4)
          reconnectTimer = setTimeout(watch, 1500 * 2 ** reconnects++);
      }
    }
  }
  function pause() {
    clearTimeout(timer);
    controller?.abort();
    stopStream();
    if (link && token && !problem) status(navigator.onLine ? "已暂停" : "离线");
  }
  function resume() {
    if (link && token && !problem) {
      attempt = 0;
      schedule(200);
    }
  }
  document.addEventListener("compositionend", () => {
    if (state === "待同步") schedule();
  });
  window.addEventListener("offline", pause);
  window.addEventListener("pagehide", pause);
  for (const ev of ["online", "pageshow", "focus"])
    window.addEventListener(ev, resume);
  document.addEventListener("visibilitychange", () =>
    document.hidden ? pause() : resume(),
  );
  function cleanURL(raw) {
    const u = new URL(raw, location.origin);
    if (
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.pathname !== "/api/sync" ||
      !(
        u.origin === location.origin ||
        (u.hostname === "127.0.0.1" &&
          u.protocol === "http:" &&
          location.hostname === "127.0.0.1")
      )
    )
      throw Error("只允许本站 /api/sync 或本机同步服务");
    return u.href;
  }
  async function connect(raw, secret) {
    const url = cleanURL(raw);
    if (secret.length < 32) throw Error("请填写至少 32 位的服务密钥");
    const initial = db.revision();
    const info = await call(url, secret, { action: "head" });
    if (!info.id || !Number.isSafeInteger(info.rev))
      throw Error("同步服务响应无效");
    if (link && info.id !== link.id)
      throw Error("服务库已更换，请先导出本地备份");
    if (!link) {
      if (
        !confirm(
          info.rev
            ? "服务端已有大纲，将先备份本地，再用服务端内容替换本机全库。继续吗？"
            : "服务端为空，将上传当前全部笔记及图片。继续吗？",
        )
      )
        return false;
      check(initial);
      await db.backup();
      const next = {
        url,
        id: info.id,
        cursor: info.rev,
        device: crypto.randomUUID(),
        live: !!info.live,
      };
      let updates = [],
        base = [];
      if (info.rev) {
        const { delta } = await pull({ ...next, cursor: 0 }, secret, info.rev);
        const remote = new Map([...delta].filter(([, x]) => x));
        validate([...remote.values()]);
        for (const id of new Set([...rows().keys(), ...remote.keys()]))
          updates.push([id, rows().get(id), remote.get(id)]);
      } else base = Array.from(rows().keys(), (id) => [id, null]);
      check(initial);
      await apply(updates, { link: next, base });
      link = next;
    }
    token = secret;
    sessionStorage.setItem(key + link.id, secret);
    return true;
  }
  async function resolve(choice) {
    if (!problem) return;
    if (problem.localRev !== db.revision()) {
      problem = null;
      notify("本地已变化，正在重新比对");
      return;
    }
    const snap = await db.queue();
    const { plan, delta, rev } = problem;
    const label = plan.structural ? "整个大纲" : "冲突字段";
    if (
      !confirm(
        choice === "both"
          ? "原位置保留本地冲突内容，并在首页末尾添加远端节点副本，不复制子树。继续吗？"
          : "将先备份本地数据，再对" +
              label +
              "采用" +
              (choice === "local" ? "本地" : "远端") +
              "版本。继续吗？",
      )
    )
      return false;
    const head = await call(link.url, token, { action: "head" });
    if (head.rev !== rev || head.id !== link.id) {
      problem = null;
      notify("远端已变化，正在重新比对");
      return;
    }
    await db.backup();
    check(problem.localRev);
    const result = reconcile(rows(), snap.base, delta, choice);
    if (plan.structural) {
      const target = choice === "local" ? rows() : plan.remote;
      result.updates = [];
      result.rebased = [];
      for (const id of new Set([...rows().keys(), ...plan.remote.keys()])) {
        if (!same(rows().get(id), target.get(id)))
          result.updates.push([id, rows().get(id), target.get(id)]);
        if (!same(plan.remote.get(id), target.get(id)))
          result.rebased.push([id, plan.remote.get(id) ?? null]);
      }
    }
    const next = { ...link, cursor: rev };
    await apply(result.updates, { link: next, base: result.rebased }, snap);
    link = next;
    problem = null;
  }
  function panel() {
    const d = dialog("设备同步"),
      description = el(d, "p", "small");
    const hint = el(d, "p", "error");
    hint.textContent = error;
    function button(name, fn) {
      return el(d, "button", "option", name, async () => {
        if (busy || !ready()) {
          hint.textContent = "请等待本地保存和当前同步完成";
          return;
        }
        busy = true;
        clearTimeout(timer);
        controller = new AbortController();
        try {
          if ((await fn()) === false) return;
          d.close();
          error = "";
          attempt = 0;
          if (link) schedule(0);
          else status("仅本地");
        } catch (e) {
          hint.textContent = e.message;
        } finally {
          busy = false;
        }
      });
    }
    if (!link || !token) {
      description.textContent =
        "个人同步 · 使用自己的服务。密钥仅保留在此标签页会话中。新设备首次加入会先备份，再下载整个远端大纲。";
      const url = el(d, "input", "sync-input");
      url.value =
        link?.url ||
        (location.hostname === "127.0.0.1"
          ? "http://127.0.0.1:58242/api/sync"
          : "/api/sync");
      url.readOnly = !!link;
      url.setAttribute("aria-label", "同步地址");
      const secret = el(d, "input", "sync-input");
      secret.type = "password";
      secret.placeholder = "服务密钥";
      secret.autocomplete = "off";
      button("验证并连接", () => connect(url.value, secret.value.trim()));
    } else {
      description.textContent =
        state +
        " · 远端版本 " +
        link.cursor +
        " · 本机 " +
        link.device.slice(0, 8);
      db.queue()
        .then(
          (s) =>
            (description.textContent += " · " + s.base.size + " 个待确认节点"),
        )
        .catch(() => {});
      if (problem) {
        el(
          d,
          "p",
          "",
          "检测到不同版本。" +
            (problem.plan.structural
              ? "树结构或删除冲突，需要整库选择。"
              : "选择仅影响冲突字段。") +
            "可先分别导出两份 JSON。",
        );
        for (const item of problem.plan.conflicts.slice(0, 20)) {
          const p = el(d, "pre", "conflict");
          p.textContent =
            "本地　" +
            summary(item.local, item.fields) +
            "\n远端　" +
            summary(item.remote, item.fields);
        }
        el(d, "button", "option", "导出远端版本", () =>
          exportJSON([...problem.plan.remote.values()]),
        );
        if (
          !problem.plan.structural &&
          problem.plan.conflicts.every((item) =>
            item.fields.every((k) =>
              ["t", "note", "table", "image"].includes(k),
            ),
          )
        )
          button("两个版本都保留", () => resolve("both"));
        button("采用本地版本", () => resolve("local"));
        button("采用远端版本", () => resolve("remote"));
      } else button("立即同步", () => {});
    }
    el(d, "button", "option", "导出本地版本", () => exportJSON());
    if (link)
      button("断开同步，保留本地笔记", async () => {
        if (
          !confirm(
            "将清除待发送队列和连接信息。重新加入时以远端为准，建议先导出本地 JSON。继续吗？",
          )
        )
          return false;
        stopStream();
        await apply([], { link: null, base: [] });
        sessionStorage.removeItem(key + link.id);
        link = null;
        token = "";
        problem = null;
      });
  }
  function summary(x, fields) {
    if (!x) return "已删除";
    return (
      x.t +
      " " +
      fields
        .filter((k) => k !== "t" && k !== "image")
        .map((k) => JSON.stringify(x[k]))
        .join(" ")
    ).slice(0, 350);
  }
  if (link && token) schedule(0);
  return { panel, dirty, status };
}
