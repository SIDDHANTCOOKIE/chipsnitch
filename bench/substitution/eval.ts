/**
 * Can a model tell a drop-in from a look-alike? Each labelled pair is asked
 * "is B a drop-in replacement for A?" in two conditions:
 *
 *   closed: part numbers only, the model answers from what it knows
 *   open:   plus the pin-table pages of both datasheets (the pages the records cite)
 *
 * Grading never calls a model: the answer is compared with the label in pairs.json
 * (chipsnitch compare, hand-checked where they disagree). The supplier baseline is
 * "LCSC lists it as an alternate", which always says drop-in.
 *
 *   npx tsx bench/substitution/eval.ts --mode closed --limit 5
 *   npx tsx bench/substitution/eval.ts --mode open --jobs 2
 *   npx tsx bench/substitution/eval.ts --score
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { fetchDatasheet, getPart, makeProvider } from '../../src/index.js';
import type { LabelledPair } from './build.js';

const PAIRS = 'bench/substitution/pairs.json';
const OUT = 'bench/substitution/eval-results.json';

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'closed' },
    limit: { type: 'string' },
    jobs: { type: 'string', default: '2' },
    model: { type: 'string' },
    score: { type: 'boolean' },
  },
});

const Answer = z.object({
  verdict: z.enum(['drop-in', 'pin-compatible', 'not-compatible']),
  reason: z.string().describe('One sentence: the pin or rating that decides it'),
});
type Verdict = z.infer<typeof Answer>['verdict'];
interface Row { anchor: string; lcsc: string; mode: string; model: string; truth: Verdict; answer?: Verdict; reason?: string; error?: string }

const SYSTEM = `You are checking part substitutions for a PCB. A drop-in replacement fits the same footprint with every pin doing the same job (same pin numbers for power, ground and each signal) and absolute maximum ratings at least as good. Pin-compatible: same pins, but a rating is worse or unknown. Not-compatible: any pin differs, or the package differs. Answer with the verdict and the one fact that decides it.`;

async function pinPages(part: string): Promise<string> {
  const prep = await fetchDatasheet(part);
  const rec = await getPart(part, { provider: 'none' }); // cached or shared only: never extracts here
  const pages = [...new Set(rec.pins.map((p) => p.cite.page))].sort((a, b) => a - b).slice(0, 3);
  return `${rec.mpn} (${rec.manufacturer ?? ''}) datasheet:\n` + pages.map((n) => `=== page ${n} ===\n${prep.text.pages[n - 1] ?? ''}`).join('\n\n');
}

function score(rows: Row[], pairs: LabelledPair[]): void {
  // Grade against the current labels (they improve as compare() is fixed and pairs are hand-checked).
  const truth = new Map(pairs.filter((p) => p.verdict !== 'unreadable').map((p) => [`${p.anchor}->${p.lcsc}`, p.verdict as Verdict]));
  const graded = rows.filter((r) => r.answer && truth.has(`${r.anchor}->${r.lcsc}`)).map((r) => ({ ...r, truth: truth.get(`${r.anchor}->${r.lcsc}`)! }));
  const groups = new Map<string, { truth: Verdict; answer: Verdict }[]>();
  groups.set('supplier list (always drop-in)', [...truth.values()].map((t) => ({ truth: t, answer: 'drop-in' as Verdict })));
  for (const r of graded) groups.set(`${r.model}, ${r.mode} book`, [...(groups.get(`${r.model}, ${r.mode} book`) ?? []), r as { truth: Verdict; answer: Verdict }]);
  console.log('| Who answers | n | exact | not-compatible caught | unsafe "drop-in" | drop-ins called not-compatible |');
  console.log('|---|---|---|---|---|---|');
  for (const [name, rs] of groups) {
    const exact = rs.filter((r) => r.answer === r.truth).length;
    const bad = rs.filter((r) => r.truth === 'not-compatible');
    const unsafe = rs.filter((r) => r.truth !== 'drop-in' && r.answer === 'drop-in').length;
    const notSafe = rs.filter((r) => r.truth !== 'drop-in').length;
    const alarms = rs.filter((r) => r.truth === 'drop-in' && r.answer === 'not-compatible').length;
    const drop = rs.filter((r) => r.truth === 'drop-in').length;
    console.log(`| ${name} | ${rs.length} | ${exact} (${Math.round(100 * exact / rs.length)}%) | ${bad.filter((r) => r.answer === 'not-compatible').length}/${bad.length} | ${unsafe}/${notSafe} | ${alarms}/${drop} |`);
  }
}

const rows: Row[] = existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')) : [];
const allPairs = JSON.parse(await readFile(PAIRS, 'utf8')) as LabelledPair[];
if (values.score) { score(rows, allPairs); process.exit(0); }

const provider = makeProvider(undefined, values.model);
const mode = values.mode === 'open' ? 'open' : 'closed';
const pairs = allPairs.filter((p) => p.verdict !== 'unreadable' && !p.error);
const done = new Set(rows.filter((r) => r.mode === mode && r.model === provider.model && !r.error).map((r) => `${r.anchor}->${r.lcsc}`));
let todo = pairs.filter((p) => !done.has(`${p.anchor}->${p.lcsc}`));
if (values.limit) todo = todo.slice(0, Number(values.limit));
console.log(`${todo.length} pairs, mode ${mode}, model ${provider.model}`);

let next = 0;
await Promise.all(Array.from({ length: Number(values.jobs) || 1 }, async () => {
  while (next < todo.length) {
    const p = todo[next++]!;
    const row: Row = { anchor: p.anchor, lcsc: p.lcsc, mode, model: provider.model, truth: p.verdict as Verdict };
    try {
      const text = mode === 'open' ? `${await pinPages(p.anchor)}\n\n${await pinPages(p.lcsc)}` : '(no datasheets: answer from what you know about these parts)';
      const a = await provider.structured({
        system: SYSTEM,
        prompt: `Is ${p.mpn} (LCSC ${p.lcsc}) a drop-in replacement for ${p.anchorMpn} on the same footprint?`,
        datasheet: { text, pageCount: 0 },
        schema: Answer,
      });
      Object.assign(row, { answer: a.verdict, reason: a.reason });
    } catch (e) {
      row.error = (e as Error).message.split('\n')[0];
    }
    rows.push(row);
    await writeFile(OUT, JSON.stringify(rows, null, 2) + '\n');
    console.log(`${p.anchorMpn} -> ${p.mpn}: truth ${row.truth}, model ${row.answer ?? 'ERROR ' + row.error}`);
  }
}));
score(rows, allPairs);
