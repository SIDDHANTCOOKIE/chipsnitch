/**
 * Does a KiCad footprint have the pads the datasheet's package has?
 *
 * DRC cannot catch a footprint whose pad set disagrees with the part: a
 * missing exposed pad, an extra pad, or a 5-pad footprint for a 6-pin part all
 * route cleanly. This compares pad numbers with the datasheet's pin numbers.
 * It does not check pad geometry (pitch, size) or where each pad sits.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Finding, Pin } from '../schema.js';
import { expandNumbers } from './package.js';
import { lastNumbered } from './kicad.js';

export interface Footprint { name: string; pads: string[] }

/** Pad numbers of a .kicad_mod (each distinct number once; unnumbered pads such as mounting holes are skipped). */
export function readFootprint(src: string): Footprint {
  const name = /\((?:footprint|module)\s+"?([^"\s)]+)"?/.exec(src)?.[1] ?? '';
  const pads = new Set<string>();
  for (const m of src.matchAll(/\(pad\s+"([^"]*)"\s+(\w+)/g)) {
    const [, num, kind] = m;
    if (!num || kind === 'np_thru_hole') continue;
    pads.add(num);
  }
  return { name, pads: [...pads] };
}

export async function loadFootprint(ref: string, cacheDir: string): Promise<Footprint> {
  if (/\.kicad_mod$/i.test(ref) || existsSync(ref)) return readFootprint(await readFile(ref, 'utf8'));
  const m = /^([^:]+):(.+)$/.exec(ref);
  if (!m) throw new Error(`footprint must be "Library:Footprint" or a .kicad_mod path, got "${ref}"`);
  const [, lib, fp] = m;
  const file = path.join(cacheDir, 'kicad-footprints', `${lib}.pretty`, `${fp!.replace(/[^A-Za-z0-9._+-]/g, '_')}.kicad_mod`);
  if (!existsSync(file)) {
    const url = `https://gitlab.com/kicad/libraries/kicad-footprints/-/raw/master/${encodeURIComponent(lib!)}.pretty/${encodeURIComponent(fp!)}.kicad_mod`;
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (res.status === 404) throw new Error(`KiCad library has no footprint ${ref}`);
    if (res.status === 429) throw new Error('gitlab.com is rate-limiting KiCad downloads; retry later, or pass a local .kicad_mod file');
    if (!res.ok) throw new Error(`could not download ${ref}: HTTP ${res.status}`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, await res.text());
  }
  return readFootprint(await readFile(file, 'utf8'));
}

const PAD_NAME = /^(EP|E?PAD\d*|TAB|SLUG|THERMAL\w*|PAD)$/i;

/**
 * Compare pad numbers with the datasheet's pins for one package. An exposed pad
 * listed as "EP" (or similar) in the datasheet matches the footprint's extra
 * numbered pad (KiCad numbers it N+1), so the usual convention is not an error.
 */
export function compareFootprint(pins: Pin[], fp: Footprint): Finding[] {
  const findings: Finding[] = [];
  const numbered = new Set(pins.flatMap((p) => expandNumbers(p.number)).filter((n) => !PAD_NAME.test(n)).map((n) => n.toUpperCase()));
  const pads = new Set(fp.pads.map((p) => p.toUpperCase()));
  const padNames = pins.filter((p) => PAD_NAME.test(p.number.trim()));
  const last = lastNumbered(pins);

  for (const n of numbered) if (!pads.has(n)) findings.push({ severity: 'error', code: 'pad-missing', message: `pin ${n} has no pad in ${fp.name}` });
  // A tab or exposed pad that the datasheet ties to a numbered pin (SOT-223's tab = pin 2) needs no pad of its own.
  const named = (p: Pin) => p.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const untied = padNames.filter((ep) => !pins.some((q) => q !== ep && !PAD_NAME.test(q.number.trim()) && named(q) === named(ep)));
  const extra = [...pads].filter((p) => !numbered.has(p));
  // At most one extra pad per untied exposed pad: KiCad numbers it N+1 (or gives it a name such as EP).
  let epAllowed = untied.length;
  for (const p of extra) {
    if (epAllowed > 0 && (p === String(last + 1) || PAD_NAME.test(p))) { epAllowed--; continue; }
    findings.push({ severity: 'error', code: 'pad-extra', message: `${fp.name} has pad ${p}, which the datasheet's package does not list` });
  }
  if (epAllowed > 0) {
    findings.push({ severity: 'warning', code: 'pad-ep-missing', message: `the datasheet has an exposed pad (${untied.map((p) => p.name).join(', ')}), but ${fp.name} has no pad for it` });
  }
  return findings;
}
