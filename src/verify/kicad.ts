import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Finding, Pin, PinRole } from '../schema.js';
import { expandNumbers } from './package.js';

/** Minimal s-expression reader for .kicad_sym files: lists, atoms, quoted strings with escapes. */
export type Sexp = string | Sexp[];

export function parseSexp(src: string): Sexp[] {
  const out: Sexp[] = [];
  const stack: Sexp[][] = [out];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === '(') { const l: Sexp[] = []; stack[stack.length - 1]!.push(l); stack.push(l); i++; }
    else if (c === ')') { if (stack.length > 1) stack.pop(); i++; }
    else if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) { const n = src[i + 1]!; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; i += 2; }
        else s += src[i++];
      }
      i++;
      stack[stack.length - 1]!.push(s);
    } else if (/\s/.test(c)) i++;
    else {
      let s = '';
      while (i < src.length && !/[\s()"]/.test(src[i]!)) s += src[i++];
      stack[stack.length - 1]!.push(s);
    }
  }
  return out;
}

const head = (l: Sexp): string | undefined => (Array.isArray(l) && typeof l[0] === 'string' ? l[0] : undefined);
const kids = (l: Sexp, name: string): Sexp[][] => (Array.isArray(l) ? (l.filter((x) => head(x) === name) as Sexp[][]) : []);
const atom = (l: Sexp[] | undefined, i: number): string | undefined => (l && typeof l[i] === 'string' ? (l[i] as string) : undefined);

export interface KicadPin {
  number: string;
  name: string;
  type: string;
  unit: number;
}

export interface KicadSymbol {
  name: string;
  extends?: string;
  footprint?: string;
  pins: KicadPin[];
}

/** All symbols in a .kicad_sym file, with pins collected from every unit sub-symbol. */
export function readSymbols(src: string): KicadSymbol[] {
  const root = parseSexp(src).find((x) => head(x) === 'kicad_symbol_lib');
  if (!root) return [];
  return kids(root, 'symbol').map((sym) => {
    const name = atom(sym, 1) ?? '';
    const pins: KicadPin[] = [];
    const collect = (node: Sexp[], unit: number) => {
      for (const p of kids(node, 'pin')) {
        pins.push({
          type: atom(p, 1) ?? 'unspecified',
          name: atom(kids(p, 'name')[0], 1) ?? '',
          number: atom(kids(p, 'number')[0], 1) ?? '',
          unit,
        });
      }
    };
    collect(sym, 0);
    for (const sub of kids(sym, 'symbol')) {
      const m = (atom(sub, 1) ?? '').match(/_(\d+)_\d+$/);
      collect(sub, m ? Number(m[1]) : 0);
    }
    const ext = atom(kids(sym, 'extends')[0], 1);
    const fp = kids(sym, 'property').find((p) => atom(p, 1) === 'Footprint');
    return { name, pins, ...(ext ? { extends: ext } : {}), ...(atom(fp, 2) ? { footprint: atom(fp, 2)! } : {}) };
  });
}

const KICAD_RAW = 'https://gitlab.com/kicad/libraries/kicad-symbols/-/raw/master';

/**
 * Load a symbol by "Library:Symbol" from the official KiCad library (cached under
 * cacheDir), or from a local .kicad_sym file path ("path/to/lib.kicad_sym:Symbol"
 * or a single-symbol file). Follows `extends` to the parent's pins.
 */
export async function loadSymbol(ref: string, cacheDir: string): Promise<KicadSymbol> {
  const local = ref.match(/^(.*\.kicad_sym)(?::(.+))?$/);
  if (local && existsSync(local[1]!)) {
    const syms = readSymbols(await readFile(local[1]!, 'utf8'));
    const want = local[2];
    const sym = want ? syms.find((s) => s.name === want) : syms[0];
    if (!sym) throw new Error(`no symbol ${want ?? ''} in ${local[1]}`);
    let base: KicadSymbol | undefined = sym;
    for (let hops = 0; base?.extends && hops < 8; hops++) base = syms.find((s) => s.name === base!.extends);
    return base && base !== sym ? { ...sym, pins: base.pins } : sym;
  }
  const m = ref.match(/^([^:]+):(.+)$/);
  if (!m) throw new Error(`symbol reference must be "Library:Symbol" or "file.kicad_sym[:Symbol]", got "${ref}"`);
  const [, lib, name] = m as unknown as [string, string, string];
  const fetchOne = async (sym: string): Promise<KicadSymbol> => {
    const file = path.join(cacheDir, 'kicad-symbols', `${lib}.kicad_symdir`, `${sym.replace(/[^A-Za-z0-9._+-]/g, '_')}.kicad_sym`);
    let src: string;
    if (existsSync(file)) src = await readFile(file, 'utf8');
    else {
      const url = `${KICAD_RAW}/${encodeURIComponent(lib)}.kicad_symdir/${encodeURIComponent(sym)}.kicad_sym`;
      // GitLab rate-limits anonymous raw downloads (429). Retry briefly on blips, but never
      // sit out a long Retry-After (it can be most of an hour): fail with a clear message.
      let res: Response | undefined;
      for (let i = 0; i < 3; i++) {
        if (i) await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
        res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (res.ok || (res.status !== 429 && res.status < 500)) break;
        if (Number(res.headers.get('retry-after')) > 30) break;
      }
      if (res!.status === 404) throw new Error(`KiCad library has no symbol ${lib}:${sym}`);
      if (res!.status === 429) {
        const wait = Math.ceil(Number(res!.headers.get('retry-after')) / 60);
        throw new Error(`gitlab.com is rate-limiting KiCad symbol downloads${wait ? `; retry in about ${wait} min` : ''}, or pass a local file.kicad_sym:Symbol`);
      }
      if (!res!.ok) throw new Error(`could not download KiCad symbol ${lib}:${sym} (HTTP ${res!.status})`);
      src = await res!.text();
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, src);
    }
    const s = readSymbols(src).find((x) => x.name === sym);
    if (!s) throw new Error(`symbol ${sym} not found in ${lib}`);
    return s;
  };
  // Derived symbols can chain (MAX485E -> MAX481E -> LTC2850xS8): follow to the one with pins.
  const sym = await fetchOne(name);
  let base = sym;
  for (let hops = 0; base.extends && hops < 8; hops++) base = await fetchOne(base.extends);
  return base === sym ? sym : { ...sym, pins: base.pins };
}

/** Pin names compare loosely: case, overbars (~{RST}), separators and alternate-function suffixes. */
export function normName(n: string): string {
  return n.toUpperCase().replace(/~\{([^}]*)\}/g, '$1').replace(/[~{}#*_\-\s]/g, '').replace(/\(.*\)$/, '');
}

/** Names datasheets and KiCad use interchangeably for supply pins. */
const SUPPLY_ALIASES: string[][] = [
  ['GND', 'GROUND', 'V-', 'VSS', 'VEE', 'VCC-'],
  ['VCC', 'V+', 'VDD', 'VS', 'VCC+'],
];

/** True if `short` is an in-order abbreviation of `long` (RST of RESET, GND of GROUND). */
function abbreviates(short: string, long: string): boolean {
  if (short.length < 3 || short.length >= long.length || short[0] !== long[0]) return false;
  let i = 0;
  for (const ch of long) if (ch === short[i]) i++;
  return i === short.length;
}

function partsAgree(a: string, b: string): boolean {
  return a === b || a.startsWith(b) || b.startsWith(a) || abbreviates(a, b) || abbreviates(b, a);
}

export function namesAgree(datasheet: string, symbol: string): boolean {
  const rawA = datasheet.trim().toUpperCase().replace(/[–—]/g, '-');
  const rawB = symbol.trim().toUpperCase().replace(/[–—]/g, '-');
  // D+ and D-, IN+ and IN- are a pair, never the same pin.
  const sign = (r: string) => /[+-]$/.test(r) ? r.slice(-1) : '';
  if (sign(rawA) && sign(rawB) && sign(rawA) !== sign(rawB)) return false;
  // Op-amp style unit pins: KiCad names them "+"/"-", datasheets "1IN+"/"2IN-".
  if (rawB === '+' || rawB === '-') return rawA.endsWith(rawB);
  if (rawA === '+' || rawA === '-') return rawB.endsWith(rawA);
  // Active-low spellings: nSLEEP, QSPI_CSn and ~{SLEEP} are the same pin.
  const activeLow = (raw: string) => raw.trim().replace(/^n(?=[A-Z])/, '').replace(/(?<=[A-Z0-9])_?n$/, '');
  if (normName(activeLow(datasheet)) && normName(activeLow(datasheet)) === normName(activeLow(symbol))) return true;
  const split = (raw: string) => raw.split(/[/,]/).map((x) => x.trim()).filter(Boolean);
  for (const x of split(rawA)) for (const y of split(rawB)) {
    if (SUPPLY_ALIASES.some((g) => g.includes(x) && g.includes(y))) return true;
  }
  const a = normName(datasheet);
  const b = normName(symbol);
  if (!a || !b) return true;
  const as = split(rawA).map(normName).filter(Boolean);
  const bs = split(rawB).map(normName).filter(Boolean);
  return partsAgree(a, b) || as.some((x) => bs.some((y) => partsAgree(x, y)));
}

const PAD_NAME = /^(EP|E?PAD|GNDPAD|POWERPAD|THERMAL\w*|TAB|SLUG|PGNDPAD|VSSPAD)$/;

/**
 * Datasheets call the exposed pad "EP"/"PowerPAD"; KiCad numbers it after the last pin
 * (pad 9 of an SOIC-8) and names it EP, PAD, GNDPAD and so on.
 */
export function isExposedPadPin(kps: KicadPin[], number: string, lastNumberedPin: number): boolean {
  return kps.some((kp) => PAD_NAME.test(normName(kp.name))) || (/^\d+$/.test(number) && Number(number) === lastNumberedPin + 1);
}

/** Highest numeric pin number in a datasheet pin list. */
export function lastNumbered(pins: Pin[]): number {
  return Math.max(0, ...pins.flatMap((p) => expandNumbers(p.number)).filter((n) => /^\d+$/.test(n)).map(Number));
}

/** Role a KiCad pin implies, mirroring the rules in copperhead PR #589 (D2). */
export function symbolRole(p: KicadPin): PinRole | null {
  const n = normName(p.name);
  if (p.type === 'no_connect') return 'nc';
  // "G" is ground on some symbols but a MOSFET gate on others: trust the pin type.
  if (n === 'G') return p.type === 'input' || p.type === 'output' || p.type === 'bidirectional' ? 'signal' : 'gnd';
  if (/^(\w*GND\w*|VSS\w*)$/.test(n)) return 'gnd';
  if (n === 'EP' || n === 'PAD' || /^\d+$/.test(n) || n === '') return null;
  if (p.type === 'power_in' || p.type === 'power_out') return 'power';
  return 'signal';
}

/** Compare the datasheet's pins for one package against a KiCad symbol. */
export function compareWithSymbol(pins: Pin[], sym: KicadSymbol, atOf: (p: Pin) => string): Finding[] {
  const findings: Finding[] = [];
  const byNum = new Map<string, KicadPin[]>();
  for (const kp of sym.pins) {
    const k = kp.number.toUpperCase();
    byNum.set(k, [...(byNum.get(k) ?? []), kp]);
  }
  const covered = new Set<string>();
  for (const p of pins) {
    for (const n of expandNumbers(p.number)) {
      const k = n.toUpperCase();
      covered.add(k);
      const kps = byNum.get(k);
      if (!kps) {
        if (p.role !== 'nc' && !/^(EP|PAD|POWERPAD)$/i.test(n)) {
          findings.push({ severity: 'error', code: 'symbol-missing-pin', message: `datasheet pin ${n} (${p.name}) has no pin in symbol ${sym.name}`, at: atOf(p) });
        }
        continue;
      }
      if (!kps.some((kp) => namesAgree(p.name, kp.name) || /^~?$/.test(kp.name) || /^\d+$/.test(kp.name))) {
        findings.push({ severity: 'error', code: 'symbol-name-mismatch', message: `pin ${n}: datasheet says ${p.name}, symbol says ${kps.map((x) => x.name).join('/')}`, at: atOf(p) });
      }
      const roles = kps.map(symbolRole).filter((r): r is PinRole => r !== null);
      if (roles.length && !roles.includes(p.role) && !(p.role === 'nc' && roles.includes('signal'))) {
        findings.push({ severity: 'warning', code: 'symbol-role-mismatch', message: `pin ${n} (${p.name}): datasheet role ${p.role}, symbol implies ${roles.join('/')}`, at: atOf(p) });
      }
    }
  }
  const exposed = pins.filter((p) => !expandNumbers(p.number).some((n) => /^\d+$/.test(n)));
  const last = lastNumbered(pins);
  for (const [k, kps] of byNum) {
    if (covered.has(k) || kps.every((kp) => kp.type === 'no_connect')) continue;
    const looksLikePad = isExposedPadPin(kps, k, last);
    const ep = exposed[0];
    if (ep && looksLikePad) {
      const roles = kps.map(symbolRole).filter((r): r is PinRole => r !== null);
      if (roles.length && !roles.includes(ep.role)) {
        findings.push({ severity: 'warning', code: 'symbol-role-mismatch', message: `exposed pad (symbol pin ${k} ${kps[0]!.name}): datasheet role ${ep.role}, symbol implies ${roles.join('/')}`, at: atOf(ep) });
      }
      continue;
    }
    if (/^(EP|PAD)$/i.test(k)) continue;
    findings.push({ severity: 'warning', code: 'symbol-extra-pin', message: `symbol ${sym.name} pin ${k} (${kps[0]!.name}) is not in the datasheet pin list` });
  }
  return findings;
}
