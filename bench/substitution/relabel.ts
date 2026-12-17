/** Re-run compare() on every labelled pair from cached records only (never extracts). */
import { readFile, writeFile } from 'node:fs/promises';
import { compare } from '../../src/index.js';
import type { LabelledPair } from './build.js';
const P = 'bench/substitution/pairs.json';
const pairs = JSON.parse(await readFile(P, 'utf8')) as LabelledPair[];
for (const p of pairs) {
  const before = p.verdict;
  try {
    const r = await compare(p.anchor, p.lcsc, { provider: 'none' });
    Object.assign(p, { verdict: r.verdict, errors: r.findings.filter((f) => f.severity === 'error').map((f) => f.message), warnings: r.findings.filter((f) => f.severity === 'warning').map((f) => f.message), packages: [r.a.package, r.b.package] });
    delete p.error;
  } catch (e) {
    Object.assign(p, { verdict: 'unreadable', errors: [], warnings: [], error: (e as Error).message.split('\n')[0] });
  }
  if (before !== p.verdict) console.log(`${p.anchorMpn} -> ${p.mpn}: ${before} -> ${p.verdict}${p.error ? ` (${p.error.slice(0, 90)})` : ''}`);
}
await writeFile(P, JSON.stringify(pairs, null, 2) + '\n');
const t = pairs.reduce<Record<string, number>>((m, p) => ((m[p.verdict] = (m[p.verdict] ?? 0) + 1), m), {});
console.log(t);
