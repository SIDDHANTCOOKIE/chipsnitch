/**
 * Check a whole BOM against live LCSC data: stock for the quantity you need,
 * lifecycle and JLCPCB assembly class. No model is called, so it is cheap
 * enough to run on every pull request.
 *
 * Reads CSV or TSV with a header row. It looks for an LCSC column (LCSC,
 * "LCSC Part #", "JLCPCB Part #") first, then an MPN column (MPN, "Manufacturer
 * Part Number", "Part Number"), and a quantity column (Quantity, Qty), which is
 * multiplied by `boards`.
 */
import { availability, type Availability } from './sourcing.js';

export interface BomLine {
  row: number;
  part: string;
  designators?: string;
  quantity: number;
  status: 'ok' | 'low-stock' | 'out-of-stock' | 'lifecycle' | 'not-found';
  stock?: number;
  lifecycle?: string;
  jlcAssembly?: Availability['jlcAssembly'];
  lcsc?: string;
  mpn?: string;
  note?: string;
}

export interface BomReport {
  file: string;
  boards: number;
  retrievedAt: string;
  lines: BomLine[];
  problems: number;
}

/** Split one CSV/TSV line, honouring double quotes. */
export function splitRow(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q;
    } else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const LCSC_COLS = ['lcsc', 'lcscpart', 'lcscpartnumber', 'jlcpcbpart', 'jlcpcbpartnumber', 'lcscpartno'];
const MPN_COLS = ['mpn', 'manufacturerpartnumber', 'manufacturerpart', 'mfrpartnumber', 'mfrpart', 'partnumber'];
const QTY_COLS = ['quantity', 'qty', 'qnty'];
const REF_COLS = ['designator', 'designators', 'reference', 'references', 'refdes', 'ref'];

export function parseBom(text: string): { part: string; quantity: number; designators?: string; row: number }[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return [];
  const sep = lines[0]!.includes('\t') ? '\t' : lines[0]!.includes(';') && !lines[0]!.includes(',') ? ';' : ',';
  const header = splitRow(lines[0]!, sep).map(norm);
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const lcsc = col(LCSC_COLS), mpn = col(MPN_COLS), qty = col(QTY_COLS), ref = col(REF_COLS);
  if (lcsc < 0 && mpn < 0) throw new Error(`no LCSC or MPN column in the header (${lines[0]})`);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitRow(lines[i]!, sep);
    const code = (lcsc >= 0 ? cells[lcsc] : '') || '';
    const part = /^C\d+$/i.test(code) ? code.toUpperCase() : (mpn >= 0 ? cells[mpn] ?? '' : '');
    if (!part) continue;
    const designators = ref >= 0 ? cells[ref] : undefined;
    const n = qty >= 0 ? Number(cells[qty]) : NaN;
    const quantity = Number.isFinite(n) && n > 0 ? n : designators ? designators.split(/[,\s]+/).filter(Boolean).length : 1;
    rows.push({ part, quantity, row: i + 1, ...(designators ? { designators } : {}) });
  }
  return rows;
}

export async function checkBom(text: string, opts: { file?: string; boards?: number; jobs?: number } = {}): Promise<BomReport> {
  const boards = opts.boards ?? 1;
  const rows = parseBom(text);
  const lines: BomLine[] = new Array(rows.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(opts.jobs ?? 3, rows.length) }, async () => {
    while (next < rows.length) {
      const i = next++;
      const r = rows[i]!;
      const need = r.quantity * boards;
      try {
        const a = await availability(r.part);
        const status: BomLine['status'] = a.stock === 0 ? 'out-of-stock' : a.stock < need ? 'low-stock' : a.lifecycle !== 'normal' ? 'lifecycle' : 'ok';
        lines[i] = {
          ...r, quantity: need, status, stock: a.stock, lifecycle: a.lifecycle, jlcAssembly: a.jlcAssembly, lcsc: a.lcsc, mpn: a.mpn,
          ...(status === 'ok' ? {} : { note: status === 'lifecycle' ? `lifecycle is "${a.lifecycle}"` : `need ${need}, ${a.stock} in stock: try chipsnitch swap ${a.lcsc}` }),
        };
      } catch (e) {
        lines[i] = { ...r, quantity: need, status: 'not-found', note: (e as Error).message.split('\n')[0]! };
      }
    }
  }));
  return { file: opts.file ?? '', boards, retrievedAt: new Date().toISOString(), lines, problems: lines.filter((l) => l.status !== 'ok').length };
}

const ICON: Record<BomLine['status'], string> = { ok: '✅', 'low-stock': '⚠️', lifecycle: '⚠️', 'out-of-stock': '❌', 'not-found': '❔' };

export function bomToMarkdown(r: BomReport): string {
  const out = [
    `## BOM check${r.file ? `: ${r.file}` : ''} (${r.boards} board${r.boards === 1 ? '' : 's'})`,
    '',
    r.problems ? `**${r.problems} of ${r.lines.length} lines need attention.**` : `All ${r.lines.length} lines are in stock with a normal lifecycle.`,
    '',
    '| | Part | Refs | Need | Stock | JLC | Note |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const l of r.lines) {
    out.push(`| ${ICON[l.status]} | ${l.mpn ?? l.part}${l.lcsc ? ` (${l.lcsc})` : ''} | ${l.designators ?? ''} | ${l.quantity} | ${l.stock === undefined ? '?' : l.stock.toLocaleString('en-US')} | ${l.jlcAssembly ?? ''} | ${(l.note ?? '').replace(/\|/g, '/')} |`);
  }
  out.push('', `Stock retrieved ${r.retrievedAt} from LCSC.`);
  return out.join('\n');
}
