import { fileURLToPath } from 'node:url';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Answer, Extraction, type AnswerRecord, type Finding, type PartRecord, type Pin, type SourceInfo } from './schema.js';
import { resolvePart, type Resolved } from './resolve.js';
import { downloadPdf, sha256 } from './fetch.js';
import { ocrPdf } from './ocr.js';
import { fromCompanionText, pdfToText, renderPages, selectPages, toCompanionText, type PdfText } from './pdf.js';
import { cacheRoot, partPaths, readJson, writeAtomic, type PartPaths } from './cache.js';
import { makeProvider, type Provider, type ProviderName } from './extract/index.js';
import { ASK_SYSTEM, EXTRACT_SYSTEM, extractUserPrompt } from './extract/prompt.js';
import { verifyExtraction } from './verify/index.js';
import { checkCitation } from './verify/citations.js';
import { compareFootprint, loadFootprint } from './verify/footprint.js';
import { compareWithSymbol, loadSymbol, namesAgree, type KicadSymbol } from './verify/kicad.js';
import { expandNumbers, parsePackage } from './verify/package.js';

export interface Options {
  /** A Provider instance, or "anthropic" / "claude-code". Default: picked from the environment. */
  provider?: Provider | ProviderName | (string & {});
  model?: string;
  /** Ignore the cached record and extract again. */
  refresh?: boolean;
  /** Cache root (default: $CHIPSNITCH_CACHE or the platform cache dir). */
  cacheDir?: string;
  /** OCR scanned datasheets (default true). */
  ocr?: boolean;
  /** Reuse a record from the bundled data/parts dataset when the PDF hash matches (default true). */
  sharedData?: boolean;
}

export interface Prepared {
  resolved: Resolved;
  paths: PartPaths;
  text: PdfText;
  source: SourceInfo;
}

/** Resolve, download and text-extract a datasheet. No model involved; results are cached. */
export async function fetchDatasheet(input: string, opts: Pick<Options, 'cacheDir' | 'ocr'> = {}): Promise<Prepared> {
  const resolved = await resolvePart(input);
  const paths = partPaths(resolved.key, opts.cacheDir ?? cacheRoot());
  if (!existsSync(paths.pdf)) {
    if (resolved.pdfPath) {
      await mkdir(paths.dir, { recursive: true });
      await copyFile(resolved.pdfPath, paths.pdf);
    } else if (resolved.url) await downloadPdf(resolved.url, paths.pdf);
  }
  const buf = await readFile(paths.pdf);
  const hash = sha256(buf);
  let text: PdfText;
  const cachedHash = await readJson<{ sha256: string; ocr?: boolean }>(`${paths.text}.meta.json`);
  let ocr = false;
  const hasText = (t: PdfText) => t.pages.some((p) => p.trim().length > 50);
  const cached = existsSync(paths.text) && cachedHash?.sha256 === hash ? fromCompanionText(await readFile(paths.text, 'utf8')) : null;
  // A cached empty text (a scan seen before OCR existed) is read again, with OCR this time.
  if (cached && (hasText(cached) || cachedHash?.ocr || opts.ocr === false)) {
    text = cached;
    ocr = cachedHash?.ocr === true;
  } else {
    text = await pdfToText(paths.pdf);
    // No text layer: a scan. Read the page images instead (slower, weaker evidence).
    if (!hasText(text) && opts.ocr !== false) {
      text = await ocrPdf(paths.pdf);
      ocr = true;
    }
    await writeAtomic(paths.text, toCompanionText(text));
    await writeAtomic(`${paths.text}.meta.json`, JSON.stringify({ sha256: hash, ...(ocr ? { ocr: true } : {}) }));
  }
  const source: SourceInfo = {
    input,
    pdfPath: paths.pdf,
    textPath: paths.text,
    sha256: hash,
    pages: text.pages.length,
    ...(ocr ? { textSource: 'ocr' as const } : {}),
    ...(resolved.url ? { url: resolved.url } : {}),
    ...(resolved.lcsc ? { lcsc: resolved.lcsc } : {}),
    ...(resolved.package ? { supplierPackage: resolved.package } : {}),
    ...(resolved.manufacturer ? { supplierManufacturer: resolved.manufacturer } : {}),
  };
  if (!text.pages.some((p) => p.trim().length > 50)) {
    throw new Error(`the datasheet PDF has no readable text${ocr ? ', even with OCR' : ' (scanned?)'}: ${paths.pdf}`);
  }
  return { resolved, paths, text, source };
}

/** Quotes matched against OCR text are weaker evidence: say so on the record. */
function withOcrNote<V extends { findings: Finding[] }>(v: V, source: SourceInfo): V {
  if (source.textSource !== 'ocr') return v;
  return { ...v, findings: [{ severity: 'warning', code: 'ocr-text', message: 'the datasheet is a scan: its text was read with OCR, so a quote can match a misread. Check pin numbers against the PDF.' }, ...v.findings] };
}

const SHARED_DIR = fileURLToPath(new URL('../data/parts/', import.meta.url));

/** The bundled record for this cache key, if it was extracted from a PDF with this hash. */
async function sharedRecord(recordPath: string, sha256: string): Promise<PartRecord | null> {
  const key = path.basename(path.dirname(recordPath));
  const rec = await readJson<PartRecord>(path.join(SHARED_DIR, `${key}.json`));
  return rec && rec.source?.sha256 === sha256 ? rec : null;
}

function providerOf(opts: Options): Provider {
  return typeof opts.provider === 'object' ? opts.provider : makeProvider(opts.provider, opts.model);
}

/** The verified part record for `input` (MPN, LCSC code, URL or PDF path). */
export async function getPart(input: string, opts: Options = {}): Promise<PartRecord> {
  const prep = await fetchDatasheet(input, opts);
  const cached = await readJson<PartRecord>(prep.paths.record);
  // 'pinpoint/part@1' is the pre-rename id of the same schema.
  const known = cached?.schema === 'chipsnitch/part@1' || (cached?.schema as string | undefined) === 'pinpoint/part@1';
  if (!opts.refresh && cached && known && cached.source.sha256 === prep.source.sha256) {
    // Verification is deterministic and cheap: re-run it so cached records get newer checks.
    const { schema: _old, verification: _v, ...facts } = cached;
    return { schema: 'chipsnitch/part@1', ...facts, verification: withOcrNote(verifyExtraction(facts, prep.text.pages, prep.resolved.package), prep.source) };
  }

  // The shared dataset: a record someone already extracted from this exact PDF (same sha256).
  // Verification re-runs against this machine's copy, so the record is checked, not trusted.
  const shared = opts.refresh || opts.sharedData === false ? null : await sharedRecord(prep.paths.record, prep.source.sha256);
  if (shared) {
    const { schema: _s, verification: _v, source: _src, ...facts } = shared;
    const record: PartRecord = { schema: 'chipsnitch/part@1', ...facts, source: prep.source, verification: withOcrNote(verifyExtraction(facts, prep.text.pages, prep.resolved.package), prep.source) };
    await writeAtomic(prep.paths.record, JSON.stringify(record, null, 2));
    return record;
  }

  const provider = providerOf(opts);
  const pages = selectPages(prep.text);
  const extraction = await provider.structured({
    system: EXTRACT_SYSTEM,
    prompt: extractUserPrompt({ ...(prep.resolved.mpn ? { mpn: prep.resolved.mpn } : {}), ...(prep.resolved.package ? { package: prep.resolved.package } : {}) }),
    datasheet: { text: renderPages(prep.text, pages), pdfPath: prep.paths.pdf, pageCount: prep.text.pages.length },
    schema: Extraction,
  });
  const verification = withOcrNote(verifyExtraction(extraction, prep.text.pages, prep.resolved.package), prep.source);
  const record: PartRecord = {
    schema: 'chipsnitch/part@1',
    ...extraction,
    source: prep.source,
    verification,
    extractedBy: { provider: provider.name, model: provider.model },
    extractedAt: new Date().toISOString(),
  };
  await writeAtomic(prep.paths.record, JSON.stringify(record, null, 2));
  return record;
}

/** Answer a free-form question from the datasheet, with re-checked citations. */
export async function ask(input: string, question: string, opts: Options = {}): Promise<AnswerRecord> {
  const prep = await fetchDatasheet(input, opts);
  const provider = providerOf(opts);
  const pages = selectPages(prep.text, 40, 400_000);
  const answer = await provider.structured({
    system: ASK_SYSTEM,
    prompt: `Question: ${question}`,
    datasheet: { text: renderPages(prep.text, pages), pdfPath: prep.paths.pdf, pageCount: prep.text.pages.length },
    schema: Answer,
    maxTokens: 8000,
  });
  const citationChecks = answer.citations.map((c, i) => checkCitation(c, prep.text.pages, `citations[${i}]`));
  return { question, ...answer, source: prep.source, citationChecks };
}

/** Pick the package whose pins should be compared: by name, else by pin count, else the supplier's, else the first. */
export function pickPackage(rec: PartRecord, want?: string, pinCount?: number): string | undefined {
  const names = [...new Set(rec.pins.map((p) => p.package))];
  if (want) return names.find((n) => n.toLowerCase().includes(want.toLowerCase())) ?? names.find((n) => parsePackage(n)?.count === parsePackage(want)?.count);
  if (pinCount !== undefined) {
    const byCount = rec.packages.find((p) => p.pin_count === pinCount || p.pin_count + (p.exposed_pad ? 1 : 0) === pinCount);
    if (byCount && names.includes(byCount.name)) return byCount.name;
  }
  const sup = rec.source.supplierPackage ? parsePackage(rec.source.supplierPackage) : null;
  if (sup) {
    const p = rec.packages.find((x) => x.pin_count === sup.count);
    if (p && names.includes(p.name)) return p.name;
  }
  return names[0];
}

export function pinsOf(rec: PartRecord, pkg: string | undefined): Pin[] {
  return rec.pins.filter((p) => p.package === pkg);
}

export interface SymbolCheck {
  ok: boolean;
  part: string;
  package: string | undefined;
  symbol: { name: string; footprint?: string; pins: number };
  findings: Finding[];
}

/** Does a KiCad symbol match the real part? `symbolRef` is "Library:Symbol" or "file.kicad_sym[:Symbol]". */
export async function checkSymbol(input: string, symbolRef: string, opts: Options & { package?: string } = {}): Promise<SymbolCheck> {
  const rec = await getPart(input, opts);
  const sym: KicadSymbol = await loadSymbol(symbolRef, opts.cacheDir ?? cacheRoot());
  const distinct = new Set(sym.pins.map((p) => p.number)).size;
  const pkg = pickPackage(rec, opts.package, distinct);
  const pins = pinsOf(rec, pkg);
  const idx = new Map(rec.pins.map((p, i) => [p, i]));
  const findings = compareWithSymbol(pins, sym, (p) => `pins[${idx.get(p)}]`);
  return {
    ok: !findings.some((f) => f.severity === 'error'),
    part: rec.mpn,
    package: pkg,
    symbol: { name: sym.name, pins: distinct, ...(sym.footprint ? { footprint: sym.footprint } : {}) },
    findings,
  };
}

export interface FootprintCheck { ok: boolean; part: string; package: string | undefined; footprint: { name: string; pads: number }; findings: Finding[] }

/** Does a KiCad footprint have exactly the pads the datasheet's package has? `ref` is "Library:Footprint" or a .kicad_mod path. */
export async function checkFootprint(input: string, ref: string, opts: Options & { package?: string } = {}): Promise<FootprintCheck> {
  const rec = await getPart(input, opts);
  const fp = await loadFootprint(ref, opts.cacheDir ?? cacheRoot());
  const pkg = pickPackage(rec, opts.package, fp.pads.length);
  const findings = compareFootprint(pinsOf(rec, pkg), fp);
  return { ok: !findings.some((f) => f.severity === 'error'), part: rec.mpn, package: pkg, footprint: { name: fp.name, pads: fp.pads.length }, findings };
}

export type CompareVerdict = 'drop-in' | 'pin-compatible' | 'not-compatible';

export interface Comparison {
  verdict: CompareVerdict;
  a: { part: string; package: string | undefined };
  b: { part: string; package: string | undefined };
  findings: Finding[];
}

const PAD_NUMBER = /^(EP|E?PAD\d*|TAB|SLUG|THERMAL\w*)$/i;

const SIGNAL_SYNONYMS = [['DO', 'SO', 'SDO', 'MISO', 'DOUT'], ['DI', 'SI', 'SDI', 'MOSI', 'DIN'], ['SCK', 'CLK', 'SCLK'], ['CS', 'SS', 'CE'],
  ['FB', 'VFB', 'VSENSE', 'SENSE'], ['BOOT', 'BST', 'VBST', 'BOOTSTRAP', 'CB'], ['PH', 'SW', 'LX', 'PHASE']];

/** "1OUT", "Out1", "Output A" -> "1 OUT"; "T2OUT", "TOUT2" -> "2 OUT T": unit order and spelling removed. */
export function canonicalPinName(name: string): string {
  let s = name.toUpperCase().replace(/[–—]/g, '-').replace(/OUTPUTS?/g, 'OUT').replace(/INPUTS?/g, 'IN');
  const toks = s.match(/[A-Z]+|\d+|[+-]/g) ?? [];
  const out: string[] = [];
  for (const t of toks) {
    const m = /^([TR])(OUT|IN)$/.exec(t);
    if (m) out.push(m[1]!, m[2]!);
    else if (/^[A-D]$/.test(t) && toks.length > 1 && toks.some((x) => /^(OUT|IN)$/.test(x))) out.push(String(t.charCodeAt(0) - 64));
    else out.push(t);
  }
  return out.sort().join(' ');
}

/** Pin names for the same job, across vendors: aliases in parentheses, "D+" vs "UD+", "DO" vs "SO". */
export function sameSignal(a: string, b: string): boolean {
  if (namesAgree(a, b)) return true;
  if (canonicalPinName(a) && canonicalPinName(a) === canonicalPinName(b)) return true;
  const toks = (s: string) => s.toUpperCase().replace(/[–—]/g, '-').split(/[\s/(),_.]+/).map((t) => t.replace(/^~|#$|^N(?=[A-Z]{2})/g, '')).filter(Boolean);
  const ta = toks(a), tb = toks(b);
  for (const x of ta) for (const y of tb) {
    if (x === y) return true;
    if (/[+-]$/.test(x) && /[+-]$/.test(y) && (x.endsWith(y) || y.endsWith(x)) && Math.abs(x.length - y.length) <= 1) return true;
    if (SIGNAL_SYNONYMS.some((g) => g.includes(x) && g.includes(y))) return true;
  }
  return false;
}

const NEG_SUPPLY = /^(V-|VEE|VSS|VNEG|-VS|V_?MINUS|AGND|DGND|GND)$/i;

/**
 * Role differences that are usually harmless, or the reason they are not an error:
 * - ground vs a negative supply (an op-amp's pin 4 is "GND" in one datasheet, "VEE" in another);
 * - a pin A leaves unconnected where B has an output: B drives a pad nothing is wired to.
 * An input on B where A has NC stays an error: it would float.
 */
export function softRoleDifference(p: Pin, q: Pin): string | undefined {
  const roles = new Set([p.role, q.role]);
  if (roles.has('gnd') && roles.has('power') && NEG_SUPPLY.test(p.name.trim()) && NEG_SUPPLY.test(q.name.trim())) {
    return 'ground in one datasheet, negative supply in the other: the same pin in single-supply use';
  }
  const [nc, other] = p.role === 'nc' ? [p, q] : q.role === 'nc' ? [q, p] : [undefined, undefined];
  if (nc && other && other.role === 'signal' && (other.type === 'output' || other.type === 'open_drain')) {
    return `${other.name} is an output on a pin the other part leaves unconnected; fine if that pad is unconnected`;
  }
  return undefined;
}

/** The numbered pin a tab or exposed pad is tied to (same role and name), if any. */
export function tiedPin(pad: Pin, pins: Pin[]): Pin | undefined {
  if (!PAD_NUMBER.test(pad.number.trim())) return undefined;
  return pins.find((q) => q !== pad && /^\d/.test(q.number.trim()) && q.role === pad.role && namesAgree(q.name, pad.name));
}

/** `pins` without tied tabs that `other` has no pin number for; each one dropped is noted as info. */
export function dropTiedPads(pins: Pin[], other: Pin[], part: string, otherPart: string, findings: Finding[]): Pin[] {
  const otherNumbers = new Set(other.flatMap((p) => expandNumbers(p.number).map((n) => n.toUpperCase())));
  return pins.filter((p) => {
    const tied = tiedPin(p, pins);
    if (!tied || expandNumbers(p.number).some((n) => otherNumbers.has(n.toUpperCase()))) return true;
    findings.push({ severity: 'info', code: 'tied-pad', message: `${part} lists its ${p.number} (${p.name}) separately; it is tied to pin ${tied.number}, and ${otherPart} doesn't list it` });
    return false;
  });
}

function ratingKey(parameter: string, pins: string): string {
  return `${parameter} ${pins}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Is B a safe replacement for A? Deterministic over the two records: same package
 * size, same pin function on every pin number, and B's ratings at least as wide as A's.
 */
export async function compare(inputA: string, inputB: string, opts: Options & { package?: string } = {}): Promise<Comparison> {
  const [a, b] = [await getPart(inputA, opts), await getPart(inputB, opts)];
  const pa = pickPackage(a, opts.package);
  const findings: Finding[] = [];
  const allA = pinsOf(a, pa);
  const pb = pickPackage(b, opts.package, new Set(allA.flatMap((p) => expandNumbers(p.number))).size) ?? pickPackage(b);
  const allB = pinsOf(b, pb);
  // A tab the datasheet ties to a numbered pin (SOT-223/DPAK tab = VOUT) is the same
  // net, not an extra pin: ignore it when the other datasheet doesn't list it separately.
  const pinsA = dropTiedPads(allA, allB, a.mpn, b.mpn, findings);
  const pinsB = dropTiedPads(allB, allA, b.mpn, a.mpn, findings);
  if (!allA.length || !allB.length) {
    const [who, pkg] = !allA.length ? [a.mpn, pa] : [b.mpn, pb];
    throw new Error(`cannot compare: ${who} has no pins for package ${pkg ?? '(none)'}; pass --package`);
  }
  const countA = new Set(pinsA.flatMap((p) => expandNumbers(p.number))).size;
  const mapB = new Map<string, Pin>();
  for (const p of pinsB) for (const n of expandNumbers(p.number)) mapB.set(n.toUpperCase(), p);
  const countB = mapB.size;
  if (countA !== countB) findings.push({ severity: 'error', code: 'pin-count', message: `${pa}: ${countA} pins vs ${pb}: ${countB} pins` });

  let pinMismatch = false;
  let signalDiffers = false;
  for (const p of pinsA) {
    for (const n of expandNumbers(p.number)) {
      const q = mapB.get(n.toUpperCase());
      if (!q) {
        pinMismatch = true;
        findings.push({ severity: 'error', code: 'pin-missing', message: `pin ${n} (${p.name}) has no counterpart in ${b.mpn}` });
      } else if (q.role !== p.role && softRoleDifference(p, q)) {
        findings.push({ severity: 'warning', code: 'pin-role-soft', message: `pin ${n}: ${p.name} (${p.role}) vs ${q.name} (${q.role}): ${softRoleDifference(p, q)}` });
      } else if (q.role !== p.role) {
        pinMismatch = true;
        findings.push({ severity: 'error', code: 'pin-role', message: `pin ${n}: ${p.name} (${p.role}) vs ${q.name} (${q.role})` });
      } else if (!sameSignal(p.name, q.name)) {
        // Two signal pins with different jobs (RTS vs GPIO.4) make it not a drop-in, even with matching roles.
        if (p.role === 'signal') signalDiffers = true;
        findings.push({ severity: 'warning', code: 'pin-name', message: `pin ${n}: ${p.name} vs ${q.name}: same role, check the function (${p.function} / ${q.function})` });
      }
    }
  }

  let ratingsNarrower = false;
  const bRatings = new Map(b.abs_max.map((r) => [ratingKey(r.parameter, r.pins), r]));
  for (const r of a.abs_max) {
    const s = bRatings.get(ratingKey(r.parameter, r.pins));
    if (!s || s.unit !== r.unit) continue;
    if (r.max !== null && s.max !== null && s.max < r.max) {
      ratingsNarrower = true;
      findings.push({ severity: 'warning', code: 'abs-max-lower', message: `${r.parameter}${r.pins ? ` (${r.pins})` : ''}: max ${s.max} ${s.unit} vs ${r.max} ${r.unit}` });
    }
    if (r.min !== null && s.min !== null && s.min > r.min) {
      ratingsNarrower = true;
      findings.push({ severity: 'warning', code: 'abs-min-higher', message: `${r.parameter}${r.pins ? ` (${r.pins})` : ''}: min ${s.min} ${s.unit} vs ${r.min} ${r.unit}` });
    }
  }
  if (!a.abs_max.length || !b.abs_max.length) findings.push({ severity: 'info', code: 'ratings-missing', message: 'one part has no absolute maximum ratings to compare' });

  const verdict: CompareVerdict = countA !== countB || pinMismatch ? 'not-compatible' : ratingsNarrower || signalDiffers ? 'pin-compatible' : 'drop-in';
  return { verdict, a: { part: a.mpn, package: pa }, b: { part: b.mpn, package: pb }, findings };
}

/** Copy the cached datasheet and its text companion into `dir` (e.g. a repo's docs/datasheets/). */
export async function exportDatasheet(rec: PartRecord, dir: string): Promise<{ pdf: string; text: string }> {
  const base = path.join(dir, `${rec.mpn.replace(/[^A-Za-z0-9._-]+/g, '_')}.pdf`);
  await mkdir(dir, { recursive: true });
  await copyFile(rec.source.pdfPath, base);
  await writeAtomic(`${base}.txt`, await readFile(rec.source.textPath, 'utf8'));
  return { pdf: base, text: `${base}.txt` };
}
