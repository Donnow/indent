import type { ChangeNotifier } from "../notifier.ts";
const encoder = new TextEncoder();

export function watchResponse(
  hasChanges: () => Promise<boolean>,
  notifier: ChangeNotifier,

  signal?: AbortSignal,
) {
  let release = () => {};
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        signal?.removeEventListener("abort", close);
      };
      const close = () => {
        if (closed) return;
        cleanup();
        try {
          controller.close();
        } catch {
          /* Stream already closed by peer. */
        }
      };
      release = cleanup;
      const send = () => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode("data: refresh\n\n"));
        } catch {
          close();
        }
      };
      unsubscribe = notifier.subscribe(send);
      signal?.addEventListener("abort", close, { once: true });
      if (signal?.aborted) {
        close();
        return;
      }
      try {
        if (await hasChanges()) send();
      } catch {
        close();
      }
    },
    cancel() {
      release();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    },
  });
}
