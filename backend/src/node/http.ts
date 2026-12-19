import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
function toWebRequest(req: IncomingMessage, signal: AbortSignal) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }
  const host = req.headers.host || "127.0.0.1";
  const url = new URL(req.url || "/", `http://${host}`);
  const method = req.method || "GET";
  const hasBody = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
    signal,
  };
  if (hasBody) {
    init.body = Readable.toWeb(req) as unknown as BodyInit;
    init.duplex = "half";
  }
  return new Request(url, init);
}

async function writeWebResponse(response: Response, res: ServerResponse) {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(response.status, headers);
  if (!response.body) {
    res.end();
    return;
  }
  res.flushHeaders();
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || res.destroyed || res.writableEnded) break;
      if (!res.write(value)) {
        await new Promise<void>((resolveDrain) => {
          const finish = () => {
            res.off("drain", finish);
            res.off("close", finish);
            resolveDrain();
          };
          res.once("drain", finish);
          res.once("close", finish);
        });
      }
    }
  } catch {
    /* Peer disconnected while streaming. */
  } finally {
    await reader.cancel().catch(() => {});
    if (!res.destroyed && !res.writableEnded) res.end();
  }
}

export function createNodeServer(
  fetch: (request: Request) => Promise<Response>,
) {
  return createServer((req, res) => {
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    void (async () => {
      try {
        const reply = await fetch(toWebRequest(req, controller.signal));
        if (!res.destroyed && !res.writableEnded)
          await writeWebResponse(reply, res);
      } catch {
        if (!res.headersSent && !res.destroyed) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "同步服务异常" }));
        } else if (!res.destroyed && !res.writableEnded) {
          res.end();
        }
      }
    })();
  });
}
