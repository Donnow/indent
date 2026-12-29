import {
  request,
  pull,
  syncURL,
  watchChanges,
} from "../../infrastructure/syncClient.ts";
import { cloud, accountId } from "../../infrastructure/account.ts";
import { showSyncPanel } from "./panel.ts";
import { reconcile, same } from "@indent/shared/domain/merge.js";
import { validate } from "@indent/shared/domain/model.ts";

export async function syncController({
  db,
  rows,
  apply,
  notify,
  onStatus,
  confirmAction,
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
  let token = link
    ? cloud
      ? accountId()
      : sessionStorage.getItem(key + link.id)
    : "";
  let state = link ? (token ? "待检查" : "待解锁") : "仅本地";
  const listeners = new AbortController();
  const { signal } = listeners;
  const online = () => !signal.aborted && navigator.onLine && !document.hidden;
  function status(label = state) {
    state = label;
    onStatus({ label, error: !!problem || label === "同步失败" });
  }
  function check(rev) {
    if (!ready() || db.revision() !== rev)
      throw Object.assign(Error("编辑中，稍后再试"), { retry: true });
  }
  function schedule(ms = 1200) {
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
          await request(controller.signal, link.url, token, {
            action: "receipt",
            op: link.flight.op,
            id: link.id,
          })
        ).ack,
      );
    const result = await pull(controller.signal, link, token);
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
      if (!result.nodeViews && entries.some(([, x]) => x?.view || x?.property))
        throw Error("请先升级同步服务以支持节点视图");
      const flight = { op: crypto.randomUUID(), until: snap.rev };
      await mark({ ...link, flight });
      const reply = await request(controller.signal, link.url, token, {
        action: "push",
        nodeViews: 1,
        cursor: link.cursor,
        id: link.id,
        op: flight.op,
        entries,
      });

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
      await watchChanges(link, token, watcher.signal, () => {
        if (!online()) return;
        reconnects = 0;
        schedule(250);
      });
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
  document.addEventListener(
    "compositionend",
    () => {
      if (state === "待同步") schedule();
    },
    { signal },
  );
  window.addEventListener("offline", pause, { signal });
  window.addEventListener("pagehide", pause, { signal });
  for (const ev of ["online", "pageshow", "focus"])
    window.addEventListener(ev, resume, { signal });
  document.addEventListener(
    "visibilitychange",
    () => (document.hidden ? pause() : resume()),
    { signal },
  );
  async function connect(raw, secret) {
    const url = syncURL(raw);
    if (!cloud && secret.length < 32) throw Error("请填写至少 32 位的服务密钥");
    if (cloud) secret = accountId();
    const initial = db.revision();
    const info = await request(controller.signal, url, secret, {
      action: "head",
    });

    if (link && info.id !== link.id)
      throw Error("服务库已更换，请先导出本地备份");
    if (!link) {
      if (
        !confirmAction(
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
        const { delta } = await pull(
          controller.signal,
          { ...next, cursor: 0 },
          secret,
          info.rev,
        );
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
    if (!cloud) sessionStorage.setItem(key + link.id, secret);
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
      !confirmAction(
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
    const head = await request(controller.signal, link.url, token, {
      action: "head",
    });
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
  async function disconnect() {
    stopStream();
    await apply([], { link: null, base: [] });
    sessionStorage.removeItem(key + link.id);
    link = null;
    token = "";
    problem = null;
  }

  function panel() {
    const shownLink = link,
      shownProblem = problem;
    showSyncPanel({
      link,
      locked: !token,
      state,
      error,
      problem,
      connect,
      resolve,
      disconnect,
      pending: () => db.queue().then((s) => s.base.size),
      exportJSON,
      async runAction(action) {
        if (busy || !ready()) throw Error("请等待本地保存和当前同步完成");
        if (signal.aborted || shownLink !== link || shownProblem !== problem)
          throw Error("同步状态已变化，请重新打开");
        busy = true;
        clearTimeout(timer);
        controller = new AbortController();
        try {
          if ((await action()) === false) return false;
          error = "";
          attempt = 0;
          if (link) schedule(0);
          else status("仅本地");
          return true;
        } finally {
          busy = false;
        }
      },
    });
  }
  function dispose() {
    listeners.abort();
    pause();
  }
  if (link && token) schedule(0);
  status();
  return { panel, dirty, status, dispose, isBusy: () => busy };
}
