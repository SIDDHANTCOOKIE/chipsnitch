/**
 * Substitution dataset: real supplier-suggested replacements, labelled by chipsnitch.
 *
 *   npx tsx bench/substitution/build.ts collect            # LCSC alternates for each anchor (no model)
 *   npx tsx bench/substitution/build.ts label --jobs 2     # compare() every pair (reads new datasheets)
 *
 * collect writes bench/substitution/candidates.json; label writes bench/substitution/pairs.json.
 * Both resume: a pair already labelled is not run again.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { availability, compare } from '../../src/index.js';

const DIR = 'bench/substitution';
const CANDIDATES = `${DIR}/candidates.json`;
const PAIRS = `${DIR}/pairs.json`;

export interface Candidate { anchor: string; anchorMpn: string; lcsc: string; mpn: string; sameFamily: boolean }
export interface LabelledPair extends Candidate {
  verdict: 'drop-in' | 'pin-compatible' | 'not-compatible' | 'unreadable';
  errors: string[];
  warnings: string[];
  packages?: [string | undefined, string | undefined];
  error?: string;
  labelledAt: string;
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    parts: { type: 'string', default: 'bench/parts.json' },
    per: { type: 'string', default: '3' },
    jobs: { type: 'string', default: '2' },
    limit: { type: 'string' },
  },
});

/** Same part in another grade or packaging, e.g. TPS5430DDA vs TPS5430DDAR. */
function family(mpn: string): string {
  return mpn.toUpperCase().replace(/\(.*?\)/g, '').replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

async function readJson<T>(p: string, fallback: T): Promise<T> {
  return existsSync(p) ? (JSON.parse(await readFile(p, 'utf8')) as T) : fallback;
}

async function collect(): Promise<void> {
  const parts = JSON.parse(await readFile(values.parts!, 'utf8')) as { part: string }[];
  const per = Number(values.per) || 3;
  const out: Candidate[] = [];
  for (const { part } of parts) {
    try {
      const a = await availability(part);
      // Prefer genuinely different parts over the same part in another packaging.
      const alts = [...a.alternates].sort((x, y) => Number(family(x.mpn) === family(a.mpn)) - Number(family(y.mpn) === family(a.mpn)));
      for (const alt of alts.slice(0, per)) out.push({ anchor: part, anchorMpn: a.mpn, lcsc: alt.lcsc, mpn: alt.mpn, sameFamily: family(alt.mpn) === family(a.mpn) });
      console.log(`${part}: ${a.alternates.length} alternates, kept ${Math.min(per, alts.length)}`);
    } catch (e) {
      console.log(`${part}: no LCSC data (${(e as Error).message.split('\n')[0]})`);
    }
    await new Promise((r) => setTimeout(r, 400)); // be gentle with LCSC
  }
  await mkdir(DIR, { recursive: true });
  await writeFile(CANDIDATES, JSON.stringify(out, null, 2) + '\n');
  console.log(`${out.length} candidate pairs -> ${CANDIDATES}`);
}

async function label(): Promise<void> {
  const cands = await readJson<Candidate[]>(CANDIDATES, []);
  const done = await readJson<LabelledPair[]>(PAIRS, []);
  const key = (c: Candidate) => `${c.anchor}->${c.lcsc}`;
  const seen = new Set(done.map(key));
  let todo = cands.filter((c) => !seen.has(key(c)));
  if (values.limit) todo = todo.slice(0, Number(values.limit));
  console.log(`${todo.length} pairs to label (${done.length} already done)`);
  let next = 0;
  const save = () => writeFile(PAIRS, JSON.stringify(done, null, 2) + '\n');
  await Promise.all(Array.from({ length: Math.max(1, Number(values.jobs) || 1) }, async () => {
    while (next < todo.length) {
      const c = todo[next++]!;
      const t0 = Date.now();
      let row: LabelledPair;
      try {
        const r = await compare(c.anchor, c.lcsc);
        row = {
          ...c,
          verdict: r.verdict,
          errors: r.findings.filter((f) => f.severity === 'error').map((f) => f.message),
          warnings: r.findings.filter((f) => f.severity === 'warning').map((f) => f.message),
          packages: [r.a.package, r.b.package],
          labelledAt: new Date().toISOString(),
        };
      } catch (e) {
        row = { ...c, verdict: 'unreadable', errors: [], warnings: [], error: (e as Error).message.split('\n')[0], labelledAt: new Date().toISOString() };
      }
      done.push(row);
      await save();
      console.log(`${c.anchorMpn} -> ${c.mpn}: ${row.verdict}${row.error ? ` (${row.error.slice(0, 80)})` : ''} [${Math.round((Date.now() - t0) / 1000)}s]`);
    }
  }));
  const tally = done.reduce<Record<string, number>>((m, p) => ((m[p.verdict] = (m[p.verdict] ?? 0) + 1), m), {});
  console.log('tally', tally);
}

if (positionals[0] === 'collect') await collect();
else if (positionals[0] === 'label') await label();
else console.log('usage: build.ts collect | label [--jobs 2] [--limit N]');
