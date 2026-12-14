import { readFile } from 'node:fs/promises';

/**
 * PDF -> text, one string per page, with table rows kept on one line.
 *
 * pdf.js returns positioned text runs. We group runs whose baselines are within
 * half a line of each other into one row, order each row left to right, and
 * insert a gap marker where runs are far apart, so a pin table row like
 * "1  BOOT  O  Boost capacitor ..." stays on one line instead of four.
 */
export interface PdfText {
  pages: string[];
}

interface Run { x: number; y: number; w: number; h: number; s: string }

export function rowsFromRuns(runs: Run[]): string[] {
  const live = runs.filter((r) => r.s.trim() !== '');
  if (!live.length) return [];
  live.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Run[][] = [];
  for (const r of live) {
    const row = rows[rows.length - 1];
    const ref = row?.[0];
    const tol = Math.max(2, 0.5 * Math.max(r.h, ref?.h ?? 0));
    if (row && ref && Math.abs(ref.y - r.y) <= tol) row.push(r);
    else rows.push([r]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let out = '';
    let end = -Infinity;
    for (const r of row) {
      const gap = r.x - end;
      if (out) {
        const em = Math.max(r.h, 4);
        out += gap > 2 * em ? '   ' : gap > 0.15 * em ? ' ' : '';
      }
      out += r.s;
      end = r.x + r.w;
    }
    return out.replace(/[ \t]+$/g, '');
  });
}

/** The slice of pdf.js we use (its legacy-build typings don't resolve cleanly under NodeNext). */
interface TextItem { str?: string; transform?: number[]; width?: number; height?: number }
interface PdfPage { getTextContent(): Promise<{ items: TextItem[] }>; cleanup(): void }
interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage> }
interface PdfJs {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean; verbosity?: number }): { promise: Promise<PdfDoc>; destroy(): Promise<void> };
}
let pdfjsP: Promise<PdfJs> | undefined;

/**
 * pdf.js warns "Cannot load @napi-rs/canvas" / "Cannot polyfill DOMMatrix" through
 * console.warn when loaded in Node. We only read text, so rendering support does not
 * matter; drop those lines while pdf.js is loading and parsing.
 */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const warn = console.warn;
  console.warn = (...a: unknown[]) => {
    if (typeof a[0] === 'string' && a[0].startsWith('Warning:')) return;
    warn(...a);
  };
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
}

function loadPdfJs(): Promise<PdfJs> {
  pdfjsP ??= quietly(async () => (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfJs);
  return pdfjsP;
}

export async function pdfToText(pdfPath: string): Promise<PdfText> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await readFile(pdfPath));
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  const doc = await quietly(() => task.promise);
  const pages: string[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const runs: Run[] = [];
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        const t = item.transform ?? [];
        runs.push({ x: t[4] ?? 0, y: t[5] ?? 0, w: item.width ?? 0, h: Math.abs(item.height || t[3] || 0), s: item.str });
      }
      pages.push(rowsFromRuns(runs).join('\n'));
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return { pages };
}

/** The `.pdf.txt` companion: pages separated by form feeds, with a header line per page. */
export function toCompanionText(t: PdfText): string {
  return t.pages.map((p, i) => `=== page ${i + 1} ===\n${p}`).join('\n\f\n') + '\n';
}

export function fromCompanionText(s: string): PdfText {
  const parts = s.split(/\n?\f\n?/);
  return { pages: parts.map((p) => p.replace(/^=== page \d+ ===\n?/, '').replace(/\n$/, '')) };
}

const KEY_PAGE = /absolute\s+maximum|pin\s*(configuration|description|function|assignment|out)|terminal\s+(configuration|functions)|recommended\s+operating|pin\s+no\.?|ball\s+map/i;

/**
 * The pages worth sending to a model: the first `head` pages plus any later page
 * that looks like a pin table or ratings table, capped at `maxChars`.
 */
export function selectPages(t: PdfText, head = 12, maxChars = 180_000): number[] {
  const picked: number[] = [];
  let chars = 0;
  const add = (i: number) => {
    const n = t.pages[i]?.length ?? 0;
    if (picked.includes(i) || chars + n > maxChars) return;
    picked.push(i);
    chars += n;
  };
  for (let i = 0; i < Math.min(head, t.pages.length); i++) add(i);
  for (let i = head; i < t.pages.length; i++) if (KEY_PAGE.test(t.pages[i] ?? '')) add(i);
  return picked.sort((a, b) => a - b);
}

export function renderPages(t: PdfText, indices: number[]): string {
  return indices.map((i) => `=== page ${i + 1} ===\n${t.pages[i] ?? ''}`).join('\n\n');
}
