// Reads what a caller sends, up to a size and, for uploads, a time.
import { HttpError } from './api.ts';

/** With `withinMs`, a body that is still coming in after that long is refused. */
export async function readBody(req: Request, limit: number, withinMs?: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Read as a stream, so an oversized body is refused before it is all in memory.
  const reader = req.body?.getReader();
  let slow: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => {
    if (withinMs) slow = setTimeout(() => fail(new HttpError(408, 'That took too long to arrive. Try again.')), withinMs);
  });
  const next = () => (withinMs ? Promise.race([reader!.read(), late]) : reader!.read());
  try {
    for (let r = reader && (await next()); r && !r.done; r = await next()) {
      size += r.value.length;
      if (size > limit) throw new HttpError(413, `The request is over the ${limit} byte limit.`);
      chunks.push(r.value);
    }
  } catch (e) {
    reader!.cancel().catch(() => {});
    throw e;
  } finally {
    clearTimeout(slow);
  }
  return Buffer.concat(chunks);
}
