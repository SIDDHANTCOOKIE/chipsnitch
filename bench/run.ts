/**
 * Pinout benchmark: KiCad's official symbol library is the answer key.
 * For each part, extract the pinout with the chosen provider/model and score it
 * pin by pin against the KiCad symbol (number present, name agrees, role agrees),
 * plus how many citations re-check against the datasheet.
 *
 *   npx tsx bench/run.ts [--provider anthropic|claude-code] [--model id] [--parts bench/parts.json]
 *
 * Grading never calls a model: the scores are recomputable from the cached records.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { getPart, loadSymbol, pickPackage, cacheRoot, type PartRecord } from '../src/index.js';
import { expandNumbers } from '../src/verify/package.js';
import { isExposedPadPin, lastNumbered, namesAgree, symbolRole, type KicadPin } from '../src/verify/kicad.js';
import type { PinRole } from '../src/schema.js';

/**
 * KiCad conventions that differ from the copperhead #589 roles without either being wrong:
 * - output stages typed power_out (switch nodes, motor outputs) on pins that aren't supplies;
 * - supply pins typed passive (common on MCU symbols);
 * - single-supply op-amps calling ground V-.
 */
const SUPPLY_NAME = /^(\w*V(CC|DD|BAT)\w*|V\+|VS\+?|VIN|AVCC|VBUS)$/;
function roleAccepted(ours: PinRole, kp: KicadPin): boolean {
  const r = symbolRole(kp);
  if (r === null || r === ours) return true;
  const name = kp.name.toUpperCase().replace(/~\{([^}]*)\}/g, '$1');
  if (kp.type === 'power_out' && ours === 'signal' && !/^V/.test(name)) return true;
  if (kp.type === 'passive' && ours === 'power' && SUPPLY_NAME.test(name)) return true;
  if (ours === 'gnd' && /^(V-|VEE)$/.test(name)) return true;
  return false;
}

const { values } = parseArgs({ options: { provider: { type: 'string' }, model: { type: 'string' }, parts: { type: 'string', default: 'bench/parts.json' }, out: { type: 'string', default: 'bench/results' }, jobs: { type: 'string', default: '3' } } });
const parts = JSON.parse(await readFile(values.parts!, 'utf8')) as { part: string; symbol: string }[];

interface Row { part: string; symbol: string; pins: number; found: number; nameOk: number; roleOk: number; citations: string; confidence: number; error?: string }
const rows: Row[] = new Array(parts.length);
const missesByPart: string[][] = parts.map(() => []);

async function grade(i: number): Promise<void> {
  const { part, symbol } = parts[i]!;
  const misses = missesByPart[i]!;
  try {
    const sym = await loadSymbol(symbol, cacheRoot());
    const rec: PartRecord = await getPart(part, { ...(values.provider ? { provider: values.provider } : {}), ...(values.model ? { model: values.model } : {}) });
    const pkg = pickPackage(rec, undefined, new Set(sym.pins.map((p) => p.number)).size);
    const mine = new Map<string, (typeof rec.pins)[number]>();
    for (const p of rec.pins.filter((x) => x.package === pkg)) for (const n of expandNumbers(p.number)) mine.set(n.toUpperCase(), p);
    const truth = new Map<string, typeof sym.pins>();
    for (const kp of sym.pins) truth.set(kp.number.toUpperCase(), [...(truth.get(kp.number.toUpperCase()) ?? []), kp]);
    const ours = rec.pins.filter((x) => x.package === pkg);
    const pad = ours.find((p) => !expandNumbers(p.number).some((n) => /^\d+$/.test(n)));
    const last = lastNumbered(ours);
    let found = 0, nameOk = 0, roleOk = 0;
    for (const [n, kps] of truth) {
      let p = mine.get(n);
      const isPad = !p && pad && isExposedPadPin(kps, n, last);
      if (isPad) p = pad;
      if (!p) { misses.push(`${part} pin ${n}: missing (KiCad ${kps[0]!.name})`); continue; }
      found++;
      // A pad's datasheet name (PowerPAD) never matches KiCad's (GNDPAD); grade it on role only.
      const nOk = isPad || kps.some((kp) => namesAgree(p.name, kp.name));
      const rOk = kps.some((kp) => roleAccepted(p.role, kp));
      if (nOk) nameOk++;
      if (rOk) roleOk++;
      if (!nOk || !rOk) misses.push(`${part} pin ${n}: chipsnitch ${p.name}/${p.role}, KiCad ${kps.map((k) => `${k.name}/${k.type}`).join(' | ')}`);
    }
    const v = rec.verification;
    rows[i] = { part, symbol, pins: truth.size, found, nameOk, roleOk, citations: `${v.citations.verified}/${v.citations.total}`, confidence: v.confidence };
    console.error(`${part}: ${nameOk}/${truth.size} names, ${roleOk}/${truth.size} roles, citations ${v.citations.verified}/${v.citations.total}`);
  } catch (e) {
    rows[i] = { part, symbol, pins: 0, found: 0, nameOk: 0, roleOk: 0, citations: '-', confidence: 0, error: (e as Error).message };
    console.error(`${part}: ERROR ${(e as Error).message}`);
  }
}

// Extractions are independent and slow (a model call each): run a few at once.
let next = 0;
await Promise.all(Array.from({ length: Math.max(1, Number(values.jobs) || 1) }, async () => {
  while (next < parts.length) await grade(next++);
}));
const misses = missesByPart.flat();

const ok = rows.filter((r) => !r.error);
const sum = (k: 'pins' | 'found' | 'nameOk' | 'roleOk') => ok.reduce((a, r) => a + r[k], 0);
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const label = `${values.provider ?? 'auto'}/${values.model ?? 'default'}`;
let md = `# chipsnitch pinout benchmark: ${label}\n\nAnswer key: KiCad official symbol library. ${ok.length}/${rows.length} parts ran.\n\n`;
md += `Pins found ${pct(sum('found'), sum('pins'))}, names correct ${pct(sum('nameOk'), sum('pins'))}, roles correct ${pct(sum('roleOk'), sum('pins'))}.\n\n`;
md += '| Part | Symbol | Pins | Found | Names | Roles | Citations | Confidence |\n|---|---|---|---|---|---|---|---|\n';
md += rows.map((r) => r.error ? `| ${r.part} | ${r.symbol} | error: ${r.error.slice(0, 60)} |||||| ` : `| ${r.part} | ${r.symbol} | ${r.pins} | ${r.found} | ${r.nameOk} | ${r.roleOk} | ${r.citations} | ${r.confidence} |`).join('\n') + '\n';
md += misses.length ? `\n## Mismatches (check each against the datasheet)\n\n${misses.map((m) => `- ${m}`).join('\n')}\n` : '\nNo mismatches.\n';
md += '\nGrading: names match allowing abbreviations (RST/RESET), supply aliases (GND/V-/VSS, VCC/V+/VDD) and unit pins (1IN+ vs +); the exposed pad is paired with KiCad\'s pad number; KiCad\'s power_out switch nodes and V- grounds are accepted. Everything else counts as a miss.\n';
await mkdir(values.out!, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
await writeFile(`${values.out}/${label.replace(/[^A-Za-z0-9.-]+/g, '_')}-${stamp}.md`, md);
console.log(md);
