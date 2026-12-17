/**
 * OCR for scanned datasheets: each page's largest embedded image, read with
 * tesseract.js (WebAssembly, one worker, so it stays light on a laptop).
 *
 * Scanned PDFs store a page as one big raster image, so we take the decoded
 * pixels straight from pdf.js and hand them to Tesseract as a PNM, without
 * rendering the page (which would need a native canvas module).
 *
 * OCR text is weaker evidence than a text layer: a quote can match text that
 * Tesseract misread. Records built from it carry an `ocr-text` warning.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { PdfText } from './pdf.js';
import { cacheRoot } from './cache.js';

interface ImageObj { width: number; height: number; kind: number; data?: Uint8Array | Uint8ClampedArray }

/** pdf.js ImageKind: 1 = 1 bit grayscale, 2 = RGB, 3 = RGBA. */
export function toPnm(img: ImageObj): Buffer | null {
  const { width: w, height: h, kind, data } = img;
  if (!data || !w || !h) return null;
  if (kind === 2 || kind === 3) {
    const step = kind === 3 ? 4 : 3;
    const out = Buffer.alloc(w * h * 3);
    for (let i = 0, o = 0; i < w * h; i++, o += 3) {
      out[o] = data[i * step]!; out[o + 1] = data[i * step + 1]!; out[o + 2] = data[i * step + 2]!;
    }
    return Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), out]);
  }
  if (kind === 1) {
    // Packed 1-bit rows, 1 = white in pdf.js; PBM uses 1 = black, so invert.
    const rowBytes = Math.ceil(w / 8);
    const out = Buffer.alloc(rowBytes * h);
    for (let i = 0; i < out.length; i++) out[i] = ~data[i]! & 0xff;
    return Buffer.concat([Buffer.from(`P4\n${w} ${h}\n`), out]);
  }
  return null;
}

export async function ocrPdf(pdfPath: string, opts: { maxPages?: number; log?: (s: string) => void } = {}): Promise<PdfText> {
  // pdf.js warns about canvas polyfills on load; we never render, so drop those lines.
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { if (!(typeof a[0] === 'string' && a[0].startsWith('Warning:'))) warn(...a); };
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs').finally(() => { console.warn = warn; })) as unknown as {
    OPS: Record<string, number>;
    getDocument(src: object): { promise: Promise<any>; destroy(): Promise<void> };
  };
  const { createWorker } = await import('tesseract.js');
  const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(pdfPath)), isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  // Keep tesseract's language data in chipsnitch's cache, not the working directory.
  const worker = await createWorker('eng', 1, { cachePath: path.join(cacheRoot(), 'tesseract') });
  const pages: string[] = [];
  try {
    const n = Math.min(doc.numPages, opts.maxPages ?? 16);
    for (let i = 1; i <= n; i++) {
      const page = await doc.getPage(i);
      const ops = await page.getOperatorList();
      let best: ImageObj | null = null;
      for (let k = 0; k < ops.fnArray.length; k++) {
        if (ops.fnArray[k] !== pdfjs.OPS.paintImageXObject) continue;
        const id = ops.argsArray[k][0] as string;
        const obj = await new Promise<ImageObj | null>((resolve) => page.objs.get(id, resolve));
        if (obj && (!best || obj.width * obj.height > best.width * best.height)) best = obj;
      }
      const pnm = best ? toPnm(best) : null;
      if (pnm) {
        const { data } = await worker.recognize(pnm);
        pages.push(data.text.replace(/[ \t]+\n/g, '\n').trim());
      } else pages.push('');
      opts.log?.(`ocr page ${i}/${n}`);
      page.cleanup();
    }
    for (let i = n + 1; i <= doc.numPages; i++) pages.push('');
  } finally {
    await worker.terminate();
    await task.destroy();
  }
  return { pages };
}
