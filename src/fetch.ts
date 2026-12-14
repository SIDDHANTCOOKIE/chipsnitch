import { createHash } from 'node:crypto';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export const MAX_PDF_BYTES = 60 * 1024 * 1024;

export class FetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FetchError';
  }
}

export function sha256(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function isPdf(buf: Uint8Array): boolean {
  // "%PDF-" may be preceded by a little junk; the spec allows it within the first 1024 bytes.
  const head = Buffer.from(buf.subarray(0, 1024)).toString('latin1');
  return head.includes('%PDF-');
}

/** Download a datasheet PDF to `dest` (atomically). Refuses non-PDF bodies and oversize files. */
export async function downloadPdf(url: string, dest: string, timeoutMs = 60_000): Promise<{ bytes: number; sha256: string }> {
  const res = await fetch(url, {
    headers: { 'user-agent': 'chipsnitch/0.1 (datasheet fetch)', accept: 'application/pdf,*/*;q=0.5' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new FetchError(`datasheet download failed: HTTP ${res.status} from ${new URL(url).host}`);
  const len = Number(res.headers.get('content-length') ?? '0');
  if (len > MAX_PDF_BYTES) throw new FetchError(`datasheet is ${len} bytes, over the ${MAX_PDF_BYTES}-byte limit`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_PDF_BYTES) throw new FetchError(`datasheet is over the ${MAX_PDF_BYTES}-byte limit`);
  if (!isPdf(buf)) {
    throw new FetchError(`${new URL(url).host} did not return a PDF (got ${res.headers.get('content-type') ?? 'unknown type'}). Pass a direct PDF URL or a local file.`);
  }
  await mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await writeFile(tmp, buf);
  await rename(tmp, dest);
  return { bytes: buf.byteLength, sha256: sha256(buf) };
}
