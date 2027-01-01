import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { readFile } from "node:fs/promises";

const executablePath =
  process.env.CHROME ||
  globSync(
    process.env.HOME +
      "/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell",
  ).at(-1);

const browser = await chromium.launch({ executablePath });
const url = process.env.URL || "http://127.0.0.1:58241/";

async function readDownloadJson(download) {
  const path = await download.path();
  assert.ok(path, "应生成可读取的下载文件路径");
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw);
}

const waitSaved = (page) =>
  page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "已保存",
  );

try {
  // 1. 异常关库但底层库完好：受控重连通过四重校验并恢复续存
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await waitSaved(page);

    const firstRow = page.locator(".row textarea[data-field=t]").first();
    await firstRow.fill("异常关闭前已保存");
    await waitSaved(page);

    // 模拟浏览器意外关闭现有 IDBDatabase 连接（底层库完好）
    await page.evaluate(() => {
      const orig = IDBDatabase.prototype.transaction;
      let injected = false;
      IDBDatabase.prototype.transaction = function (...args) {
        if (!injected && args[1] === "readwrite") {
          injected = true;
          this.close();
          throw new DOMException(
            "Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.",
            "InvalidStateError",
          );
        }
        return orig.apply(this, args);
      };
    });

    await firstRow.fill("安全重连后续存成功");
    await waitSaved(page);
    assert.equal(await page.locator("#storage-alert").count(), 0);
    assert.equal(await page.locator("#status.error").count(), 0);

    await page.reload();
    await waitSaved(page);
    assert.equal(
      await page.locator(".row textarea[data-field=t]").first().inputValue(),
      "安全重连后续存成功",
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 2. 跨版本升级（v3 -> v4）：收到 versionchange 后停写、警示并导出含最后一次输入的 JSON
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await waitSaved(page);

    const firstRow = page.locator(".row textarea[data-field=t]").first();
    await firstRow.fill("升级前版本内容");
    await waitSaved(page);

    const upgrader = await ctx.newPage();
    await upgrader.goto(url);
    await upgrader.waitForSelector("#status");
    await upgrader.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("wf-outline-1212", 5);
          req.onupgradeneeded = () => {};
          req.onsuccess = () => {
            req.result.close();
            resolve(undefined);
          };
          req.onerror = () => reject(req.error);
        }),
    );

    const alert = page.locator("#storage-alert");
    await alert.waitFor();
    assert.equal(await alert.getAttribute("data-kind"), "versionchange");
    assert.equal(await alert.getAttribute("data-code"), "version_upgraded");
    await page.waitForSelector("#status.error");

    await firstRow.fill("升级后仍留在内存的最后输入");
    await page.waitForTimeout(500);
    assert.notEqual(await page.locator("#status").textContent(), "已保存");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#storage-alert .storage-alert-export"),
    ]);
    const exported = await readDownloadJson(download);
    assert.equal(exported.version, 3);
    assert.ok(
      exported.rows.some((x) => x.t === "升级后仍留在内存的最后输入"),
      "导出的 JSON 必须包含升级后最后一次输入",
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 3. 底层库被清除：禁止静默重建空库，明确提示并导出含最后一次输入的 JSON
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await waitSaved(page);

    const firstRow = page.locator(".row textarea[data-field=t]").first();
    await firstRow.fill("清库前内容");
    await waitSaved(page);

    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Storage.clearDataForOrigin", {
      origin: new URL(url).origin,
      storageTypes: "indexeddb",
    });

    await firstRow.fill("清库后最后一次输入");
    await page.waitForSelector("#storage-alert");
    await page.waitForSelector("#status.error");
    assert.notEqual(await page.locator("#status").textContent(), "已保存");

    const dbExists = await page.evaluate(async () => {
      if (!indexedDB.databases) return false;
      const list = await indexedDB.databases();
      return list.some((entry) => entry.name === "wf-outline-1212");
    });
    assert.equal(dbExists, false, "底层库缺失时严禁静默重建空库");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#status"),
    ]);
    const exported = await readDownloadJson(download);
    assert.equal(exported.version, 3);
    assert.ok(
      exported.rows.some((x) => x.t === "清库后最后一次输入"),
      "导出的 JSON 必须包含清库后最后一次输入",
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 4. 库身份变更（防覆盖新库）、账号隔离校验与无隐私诊断事件校验
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await waitSaved(page);

    const checkResult = await page.evaluate(async () => {
      const { openStore } = await import("/src/infrastructure/indexedDb.js");
      const dbName = "recovery-verify-" + crypto.randomUUID();
      const secretText = "机密笔记内容-不应出现在诊断中";

      // 建立账号 A 的库并写入数据
      const storeA = await openStore(dbName, { owner: "account-a" });
      assertRows: {
        const home = { id: "home", p: null, rank: "", t: "首页" };
        const n1 = { id: "n1", p: "home", rank: "V", t: secretText };
        await storeA.commit(
          [
            ["home", undefined, home],
            ["n1", undefined, n1],
          ],
          "初始化",
        );
        break assertRows;
      }
      const oldInstance = storeA.instanceId();

      // 用账号 B 尝试读取账号 A 的库 -> 必须拒绝
      const storeB = await openStore(dbName, { owner: "account-b" });
      let ownerError = "";
      try {
        await storeB.load();
      } catch (err) {
        ownerError = err.message;
      }
      storeB.close();
      storeA.close();
      await new Promise((resolve, reject) => {
        const del = indexedDB.deleteDatabase(dbName);
        del.onsuccess = () => resolve(undefined);
        del.onerror = () => reject(del.error);
      });

      // 测试异常断连后底层库身份（instanceId）被替换为新库：必须拦截并保护新库数据
      const dbName2 = "recovery-replace-" + crypto.randomUUID();
      const s1 = await openStore(dbName2, { owner: "account-a" });
      const home = { id: "home", p: null, rank: "", t: "首页" };
      const n1 = { id: "n1", p: "home", rank: "V", t: secretText };
      await s1.commit(
        [
          ["home", undefined, home],
          ["n1", undefined, n1],
        ],
        "初始化",
      );
      const id1 = s1.instanceId();

      // 先在磁盘上将库身份与节点内容改写为“新库”，模拟底层库被替换
      const mutator = await new Promise((resolve, reject) => {
        const req = indexedDB.open(dbName2, 4);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = mutator.transaction(["meta", "nodes"], "readwrite");
        tx.objectStore("meta").put("brand-new-instance-id", "instanceId");
        tx.objectStore("nodes").put(
          { id: "n1", p: "home", rank: "V", t: "新库宝贵内容" },
          "n1",
        );
        tx.oncomplete = () => resolve(undefined);
        tx.onabort = () => reject(tx.error);
      });
      mutator.close();

      // 再触发 s1 连接异常关闭，使其进入 reconnect 校验
      const origTx = IDBDatabase.prototype.transaction;
      let replaceNow = true;
      IDBDatabase.prototype.transaction = function (...args) {
        if (replaceNow && this.name === dbName2 && args[1] === "readwrite") {
          replaceNow = false;
          this.close();
          throw new DOMException(
            "The database connection is closing.",
            "InvalidStateError",
          );
        }
        return origTx.apply(this, args);
      };

      let instanceError = "";
      try {
        await s1.commit(
          [["n1", n1, { ...n1, t: "旧窗口试图覆盖" }]],
          "试图覆盖",
        );
      } catch (err) {
        instanceError = err.message;
      } finally {
        IDBDatabase.prototype.transaction = origTx;
      }

      // 确认新库内容未被旧窗口覆盖
      const verify = await openStore(dbName2, { owner: "account-a" });
      const rows = await verify.load();
      const keptText = rows.find((r) => r.id === "n1")?.t;
      const diag = s1.diagnostics();
      verify.close();

      return {
        oldInstance,
        id1,
        ownerError,
        instanceError,
        keptText,
        diag,
        leakedSecret: JSON.stringify(diag).includes(secretText),
      };
    });

    assert.ok(checkResult.oldInstance);
    assert.ok(checkResult.id1);
    assert.match(checkResult.ownerError, /账号与本地数据库不匹配/);
    assert.match(checkResult.instanceError, /数据库身份已变化/);
    assert.equal(checkResult.keptText, "新库宝贵内容");
    assert.equal(checkResult.leakedSecret, false, "诊断日志严禁包含笔记正文");
    assert.ok(
      checkResult.diag.some((d) => d.detail === "instance_mismatch"),
      "应记录库身份不匹配诊断",
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 5. 旧版 IDB v3 (c[], 无 rank) 升级后自动落盘为纯 (p, rank)，新增节点刷新不崩，且旧备份导出有效
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    page.setDefaultTimeout(8000);
    await page.goto(new URL("/LICENSE.katex.txt", url).href);
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("wf-outline-1212", 3);
          req.onupgradeneeded = () => {
            const db = req.result;
            const nodes = db.createObjectStore("nodes");
            const rows = [
              { id: "home", p: null, c: ["n1", "n2"], t: "首页" },
              { id: "n1", p: "home", c: ["n1a"], t: "第一项" },
              { id: "n1a", p: "n1", c: [], t: "子项" },
              { id: "n2", p: "home", c: [], t: "第二项" },
            ];
            for (const x of rows) nodes.put(x, x.id);
            db.createObjectStore("meta").put(12, "rev");
            db.createObjectStore("history").put(
              {
                label: "旧编辑",
                time: Date.now() - 1000,
                before: [["n2", { id: "n2", p: "home", c: [], t: "旧二" }]],
              },
              12,
            );
            db.createObjectStore("backup").put({ time: Date.now(), rows }, 12);
            db.createObjectStore("outbox");
          };
          req.onsuccess = () => {
            req.result.close();
            resolve(undefined);
          };
          req.onerror = () => reject(req.error);
        }),
    );

    await page.goto(url);
    await waitSaved(page);

    // 验证 load() 已立即将 IndexedDB nodes 全部迁为纯 (p, rank) 且无残留 c[]
    const migratedNodes = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("wf-outline-1212", 4);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(["nodes", "history"]);
            const nReq = tx.objectStore("nodes").getAll();
            const hReq = tx.objectStore("history").get(12);
            tx.oncomplete = () => {
              db.close();
              resolve({ nodes: nReq.result, hist: hReq.result });
            };
            tx.onabort = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
    );
    assert.equal(migratedNodes.nodes.length, 4);
    for (const node of migratedNodes.nodes) {
      assert.equal("c" in node, false, "迁移后节点不应再保留 c[]");
      assert.equal(typeof node.rank, "string");
      if (node.id !== "home") assert.ok(node.rank.length > 0);
    }
    assert.equal("c" in migratedNodes.hist.before[0][1], false);
    assert.ok(migratedNodes.hist.before[0][1].rank.length > 0);

    // 新增子节点 + 改写父节点 + 刷新：不得触发「节点格式或父子关系异常」
    const firstRow = page.locator(".row textarea[data-field=t]").first();
    await firstRow.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("新增子项");
    await waitSaved(page);
    await page.reload();
    await waitSaved(page);
    const values = await page
      .locator(".row textarea[data-field=t]")
      .evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(values, ["第一项", "新增子项", "子项", "第二项"]);

    // 验证从历史窗口导出旧版 v2 备份时自动补齐合法 rank（不再产生空 rank）
    await page.click("#status");
    const [backupDownload] = await Promise.all([
      page.waitForEvent("download"),
      page
        .locator("dialog .version button")
        .filter({ hasText: "导出" })
        .click(),
    ]);
    const exportedBackup = await readDownloadJson(backupDownload);
    assert.equal(exportedBackup.version, 3);
    for (const row of exportedBackup.rows) {
      assert.equal("c" in row, false);
      if (row.id !== "home")
        assert.ok(row.rank.length > 0, "导出的旧备份非根节点必须有合法 rank");
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  // 6. 已受损的 v3->v4 混写 IndexedDB（复现「节点格式或父子关系异常」）：重启自动无损自愈
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e));
    page.setDefaultTimeout(8000);
    await page.goto(new URL("/LICENSE.katex.txt", url).href);
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("wf-outline-1212", 4);
          req.onupgradeneeded = () => {
            const db = req.result;
            for (const s of [
              "nodes",
              "meta",
              "history",
              "backup",
              "outbox",
              "oplog",
            ]) {
              if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
            }
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(["nodes", "meta", "oplog"], "readwrite");
            const nodes = tx.objectStore("nodes");
            // 复现混写状态：home 仍保留过期 c[]，n1 已被 v4 写为无 c[]，n1a 仍无 rank，d 为 v4 新增节点
            const mixed = [
              { id: "home", p: null, c: ["n1", "n2", "gone"], t: "首页" },
              { id: "n1", p: "home", rank: "F", t: "第一项已改" },
              { id: "n1a", p: "n1", c: [], t: "未改动子项" },
              { id: "n2", p: "home", c: [], t: "第二项" },
              { id: "d", p: "home", rank: "N", t: "中间新增项" },
            ];
            for (const x of mixed) nodes.put(x, x.id);
            tx.objectStore("meta").put(269, "rev");
            tx.objectStore("oplog").put(
              {
                seq: 269,
                txId: "t1",
                source: "local",
                label: "输入",
                time: Date.now(),
                ops: [],
              },
              269,
            );
            tx.oncomplete = () => {
              db.close();
              resolve(undefined);
            };
            tx.onabort = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
    );

    await page.goto(url);
    await waitSaved(page);
    const values = await page
      .locator(".row textarea[data-field=t]")
      .evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(values, [
      "第一项已改",
      "未改动子项",
      "中间新增项",
      "第二项",
    ]);

    const archivePresent = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("wf-outline-1212", 4);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(["meta", "nodes"]);
            const mReq = tx.objectStore("meta").get("pre-rank-migration-269");
            const nReq = tx.objectStore("nodes").getAll();
            tx.oncomplete = () => {
              db.close();
              resolve({
                archived:
                  Array.isArray(mReq.result) && mReq.result.length === 5,
                clean: nReq.result.every(
                  (x) => !("c" in x) && typeof x.rank === "string",
                ),
              });
            };
            tx.onabort = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
    );
    assert.deepEqual(archivePresent, { archived: true, clean: true });

    await page.reload();
    await waitSaved(page);
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  console.log("存储连接故障恢复、防空库重建、身份校验、旧库升格与导出验收通过");
} finally {
  await browser.close();
}
