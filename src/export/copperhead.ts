import type { PartRecord, PinRole } from '../schema.js';
import { isVerified } from '../verify/citations.js';
import { expandNumbers } from '../verify/package.js';

/**
 * The `pinout` record proposed for copperhead's parts manifest (copperhead PR #589,
 * add-datasheet-pinout-check): pads keyed by footprint pad number with a role and
 * name, plus one citation whose quote must appear in `<file>.txt`.
 */
export interface CopperheadPinout {
  pads: Record<string, { role: PinRole; name: string }>;
  source: { file: string; page: number; quote: string };
}

export function toCopperheadPinout(rec: PartRecord, pkg: string | undefined, datasheetFile: string): CopperheadPinout {
  const pins = rec.pins.filter((p) => p.package === pkg);
  const pads: CopperheadPinout['pads'] = {};
  for (const p of pins) {
    for (const n of expandNumbers(p.number)) {
      // An exposed pad's number differs between datasheets ("EP") and footprints ("9");
      // #589 lets the record omit exempt pads, so only numbered pads are written.
      if (!/^[A-Z]?\d+$/i.test(n)) continue;
      pads[n] = { role: p.role, name: p.name };
    }
  }
  const checks = new Map(rec.verification.citations.checks.map((c) => [c.at, c]));
  const idx = new Map(rec.pins.map((p, i) => [p, i]));
  const best = pins.find((p) => checks.get(`pins[${idx.get(p)}]`)?.status === 'exact') ??
    pins.find((p) => isVerified(checks.get(`pins[${idx.get(p)}]`)?.status ?? 'not_found')) ?? pins[0];
  const check = best ? checks.get(`pins[${idx.get(best)}]`) : undefined;
  return {
    pads,
    source: {
      file: datasheetFile.replace(/\\/g, '/'),
      page: check?.foundOnPage ?? best?.cite.page ?? 1,
      quote: best?.cite.quote ?? '',
    },
  };
}
