/**
 * Find a replacement: the supplier's listed alternates, each checked pin by pin
 * against the original's datasheet, ranked by how safe and how buyable it is.
 *
 * The alternates list comes from LCSC and is not a compatibility claim: it mixes
 * true drop-ins with look-alikes. Every candidate goes through compare(), so the
 * verdict rests on the two datasheets, not on the supplier.
 */
import { compare, type CompareVerdict, type Options } from './pipeline.js';
import { availability, type Availability } from './sourcing.js';
import type { Finding } from './schema.js';

export interface SwapCandidate {
  mpn: string;
  lcsc: string;
  /** 'unreadable' when a datasheet could not be read (e.g. a scan), so no verdict was possible. */
  verdict: CompareVerdict | 'unreadable';
  stock: number | null;
  unitPrice: number | null;
  lifecycle: string | null;
  jlcAssembly: string | null;
  /** The findings behind a not-compatible or pin-compatible verdict. */
  findings: Finding[];
  error?: string;
}

export interface SwapResult {
  part: string;
  mpn: string;
  lcsc: string;
  stock: number;
  retrievedAt: string;
  candidates: SwapCandidate[];
}

const RANK: Record<SwapCandidate['verdict'], number> = { 'drop-in': 0, 'pin-compatible': 1, unreadable: 2, 'not-compatible': 3 };

/** Rank: verdict first, then in stock before out of stock, then more stock first. */
export function rankCandidates(c: SwapCandidate[]): SwapCandidate[] {
  return [...c].sort((x, y) =>
    RANK[x.verdict] - RANK[y.verdict] ||
    Number((y.stock ?? 0) > 0) - Number((x.stock ?? 0) > 0) ||
    (y.stock ?? 0) - (x.stock ?? 0));
}

function firstPrice(a: Availability): number | null {
  return a.prices.length ? a.prices[0]!.usd : null;
}

export async function swap(part: string, opts: Options & { max?: number; jobs?: number } = {}): Promise<SwapResult> {
  const original = await availability(part);
  const alts = original.alternates.slice(0, opts.max ?? 5);
  const out: SwapCandidate[] = [];
  let next = 0;
  // Two at a time: each new datasheet is a download plus one model call.
  await Promise.all(Array.from({ length: Math.min(opts.jobs ?? 2, alts.length) }, async () => {
    while (next < alts.length) {
      const alt = alts[next++]!;
      let av: Availability | null = null;
      try { av = await availability(alt.lcsc); } catch { /* stock unknown; still compare */ }
      const base = {
        mpn: alt.mpn,
        lcsc: alt.lcsc,
        stock: av?.stock ?? null,
        unitPrice: av ? firstPrice(av) : null,
        lifecycle: av?.lifecycle ?? null,
        jlcAssembly: av?.jlcAssembly ?? null,
      };
      try {
        const c = await compare(part, alt.lcsc, opts);
        out.push({ ...base, verdict: c.verdict, findings: c.findings.filter((f) => f.severity !== 'info') });
      } catch (e) {
        const msg = (e as Error).message.split('\n')[0]!;
        const noModel = /credentials|API key|claude CLI|not logged in|ENOENT/i.test(msg);
        out.push({ ...base, verdict: 'unreadable', findings: [], error: noModel ? 'not checked yet: reading a new datasheet needs a model (set ANTHROPIC_API_KEY or log in to Claude Code)' : msg });
      }
    }
  }));
  return { part, mpn: original.mpn, lcsc: original.lcsc, stock: original.stock, retrievedAt: original.retrievedAt, candidates: rankCandidates(out) };
}

const ICON: Record<SwapCandidate['verdict'], string> = { 'drop-in': '✅', 'pin-compatible': '⚠️', unreadable: '❔', 'not-compatible': '❌' };

export function swapToMarkdown(r: SwapResult): string {
  const lines = [
    `## Replacements for ${r.mpn} (${r.lcsc}): ${r.stock.toLocaleString('en-US')} in stock`,
    '',
    'LCSC\'s listed alternates, each checked against both datasheets.',
    '',
    '| | Part | Verdict | Stock | Unit price | Why |',
    '|---|---|---|---|---|---|',
  ];
  for (const c of r.candidates) {
    const why = c.error ?? (c.findings[0]?.message ?? '');
    lines.push(`| ${ICON[c.verdict]} | ${c.mpn} (${c.lcsc}) | ${c.verdict} | ${c.stock === null ? '?' : c.stock.toLocaleString('en-US')} | ${c.unitPrice === null ? '?' : `$${c.unitPrice}`} | ${why.replace(/\|/g, '/')} |`);
  }
  if (!r.candidates.length) lines.push('| | (LCSC lists no alternates) | | | | |');
  lines.push('', `Stock retrieved ${r.retrievedAt}. A verdict covers pins, package size and absolute maximum ratings, not every electrical difference: read the datasheet before you order.`);
  return lines.join('\n');
}
