import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Turn whatever the caller has (MPN, LCSC code, URL, local PDF) into a datasheet location.
 *
 * MPN and LCSC lookups use two public, keyless endpoints: tscircuit's JLCSearch
 * (MPN -> LCSC code) and LCSC's product detail (LCSC code -> datasheet URL).
 * They are unofficial and may change; pass a URL or a local PDF to skip them.
 */
export interface Resolved {
  kind: 'file' | 'url' | 'lcsc';
  input: string;
  /** Cache key: stable, filesystem-safe. */
  key: string;
  pdfPath?: string;
  url?: string;
  lcsc?: string;
  mpn?: string;
  manufacturer?: string;
  package?: string;
}

const UA = 'chipsnitch/0.1 (+https://github.com/SIDDHANTCOOKIE/chipsnitch)';
const JLCSEARCH = 'https://jlcsearch.tscircuit.com/api/search';
const LCSC_DETAIL = 'https://wmsc.lcsc.com/ftps/wm/product/detail';

export class ResolveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResolveError';
  }
}

export function safeKey(s: string): string {
  return s.trim().replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'part';
}

export function classifyInput(input: string): 'file' | 'url' | 'lcsc' | 'mpn' {
  const s = input.trim();
  if (/^https?:\/\//i.test(s)) return 'url';
  if (/\.pdf$/i.test(s) || existsSync(s)) return 'file';
  if (/^C\d{2,}$/i.test(s)) return 'lcsc';
  return 'mpn';
}

/** GET JSON, retrying 429/5xx (JLCSearch answers "database temporarily busy" with a 500). */
async function getJson(url: string, timeoutMs = 20_000, attempts = 4): Promise<unknown> {
  let last = 0;
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) return res.json();
    last = res.status;
    if (res.status !== 429 && res.status < 500) break;
  }
  throw new ResolveError(`${new URL(url).host} returned HTTP ${last}`);
}

interface JlcComponent { lcsc: number; mfr: string; package?: string; description?: string }

/** MPN -> LCSC code. Prefers an exact (case-insensitive) MPN match, then a prefix match. */
export async function lcscForMpn(mpn: string): Promise<{ lcsc: string; mfr: string; package?: string } | null> {
  const data = (await getJson(`${JLCSEARCH}?q=${encodeURIComponent(mpn)}&limit=20`)) as { components?: JlcComponent[] };
  const list = data.components ?? [];
  const want = mpn.trim().toUpperCase();
  const pick =
    list.find((c) => c.mfr.toUpperCase() === want) ??
    list.find((c) => c.mfr.toUpperCase().startsWith(want)) ??
    list.find((c) => want.startsWith(c.mfr.toUpperCase()));
  return pick ? { lcsc: `C${pick.lcsc}`, mfr: pick.mfr, ...(pick.package ? { package: pick.package } : {}) } : null;
}

interface LcscDetail { productModel?: string; brandNameEn?: string; encapStandard?: string; pdfUrl?: string }

/** LCSC code -> datasheet URL and supplier metadata. */
export async function lcscDetail(code: string): Promise<LcscDetail> {
  const data = (await getJson(`${LCSC_DETAIL}?productCode=${encodeURIComponent(code.toUpperCase())}`)) as { result?: LcscDetail | null };
  if (!data.result) throw new ResolveError(`LCSC has no product ${code}`);
  return data.result;
}

export async function resolvePart(input: string): Promise<Resolved> {
  const kind = classifyInput(input);
  const s = input.trim();
  if (kind === 'file') {
    if (!existsSync(s)) throw new ResolveError(`no such file: ${s}`);
    return { kind, input: s, key: `file_${safeKey(path.basename(s, path.extname(s)))}`, pdfPath: path.resolve(s) };
  }
  if (kind === 'url') {
    const u = new URL(s);
    return { kind, input: s, key: `url_${safeKey(u.host + u.pathname)}`, url: s };
  }
  let lcsc = kind === 'lcsc' ? s.toUpperCase() : undefined;
  let mpn: string | undefined = kind === 'mpn' ? s : undefined;
  let pkg: string | undefined;
  if (!lcsc) {
    const hit = await lcscForMpn(s);
    if (!hit) {
      throw new ResolveError(`could not find "${s}" on LCSC/JLCPCB. Pass the datasheet URL or a local PDF path instead.`);
    }
    lcsc = hit.lcsc;
    mpn = hit.mfr;
    pkg = hit.package;
  }
  const d = await lcscDetail(lcsc);
  if (!d.pdfUrl) throw new ResolveError(`LCSC lists no datasheet for ${lcsc}. Pass the datasheet URL instead.`);
  const resolvedMpn = d.productModel ?? mpn;
  const resolvedPkg = d.encapStandard ?? pkg;
  return {
    kind: 'lcsc',
    input: s,
    key: safeKey(resolvedMpn ?? lcsc),
    url: d.pdfUrl,
    lcsc,
    ...(resolvedMpn ? { mpn: resolvedMpn } : {}),
    ...(d.brandNameEn ? { manufacturer: d.brandNameEn } : {}),
    ...(resolvedPkg ? { package: resolvedPkg } : {}),
  };
}
