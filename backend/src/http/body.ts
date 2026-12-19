export class PayloadTooLarge extends Error {}

export async function readJsonBody(request: Request, maxBodyBytes?: number) {
  if (maxBodyBytes != null) {
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBodyBytes)
      throw new PayloadTooLarge();
  }
  let text: string;
  if (maxBodyBytes != null && request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let out = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBodyBytes) {
          await reader.cancel();
          throw new PayloadTooLarge();
        }
        out += decoder.decode(value, { stream: true });
      }
      out += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    text = out;
  } else {
    text = await request.text();
    if (
      maxBodyBytes != null &&
      new TextEncoder().encode(text).byteLength > maxBodyBytes
    )
      throw new PayloadTooLarge();
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
