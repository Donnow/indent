import { afterEach, test, vi, expect } from "vitest";
import { pull, request } from "../../src/infrastructure/syncClient.ts";

const config = { id: "library", url: "https://notes.test/api/sync", cursor: 2 };
afterEach(() => vi.unstubAllGlobals());
function respond(body: unknown) {
  vi.stubGlobal("location", new URL(config.url));
  const fetch = vi.fn(async () => Response.json(body));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
test("分页必须前进，非法分片不能进入合并", async () => {
  const signal = new AbortController().signal;
  const fetch = respond({ id: config.id, rev: 3, parts: [], next: 0 });
  await expect(pull(signal, config, "test")).rejects.toThrow("分页位置");
  expect(fetch).toHaveBeenCalledOnce();
  respond({
    id: config.id,
    rev: 3,
    parts: [{ id: "one", part: 0, data: '{"id":"other"}' }],
    next: null,
  });
  await expect(pull(signal, config, "test")).rejects.toThrow("编号异常");
});
test("连接地址变更后不能向第三方发送密钥，无效回执不能被确认", async () => {
  const signal = new AbortController().signal;
  const fetch = respond({ ack: "3" });
  await expect(
    request(signal, "https://elsewhere.test/api/sync", "test", {
      action: "head",
    }),
  ).rejects.toThrow("只允许本站");
  expect(fetch).not.toHaveBeenCalled();
  await expect(
    request(signal, config.url, "test", { action: "push" }),
  ).rejects.toThrow("回执");
});
