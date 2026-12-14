/**
 * End-to-end on a real part with no model: a stub provider returns a hand-written
 * extraction of the TPS5430 datasheet, and everything else is real (LCSC lookup,
 * PDF download, text extraction, citation re-check, KiCad symbol check, exports).
 *
 *   npx tsx scripts/offline-e2e.ts
 */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSymbol, getPart, pickPackage, toCopperheadPinout, partToMarkdown, type Extraction, type Provider } from '../src/index.js';

const c = (page: number, quote: string) => ({ page, quote });
const P = 'SOIC-8 (DDA) with PowerPAD';
const tps5430: Extraction = {
  manufacturer: 'Texas Instruments',
  mpn: 'TPS5430',
  description: '3-A, wide input range, step-down converter',
  packages: [{ name: P, pin_count: 8, exposed_pad: true, cite: c(3, '8-Pin SOIC with Thermal Pad') }],
  pins: [
    { package: P, number: '1', name: 'BOOT', role: 'signal', type: 'output', function: 'Boost capacitor for the high-side FET gate driver', cite: c(3, 'BOOT   1   O') },
    { package: P, number: '2', name: 'NC', role: 'nc', type: 'no_connect', function: 'Not connected internally', cite: c(3, 'NC   2, 3   — Not connected internally.') },
    { package: P, number: '3', name: 'NC', role: 'nc', type: 'no_connect', function: 'Not connected internally', cite: c(3, 'NC   2, 3   — Not connected internally.') },
    { package: P, number: '4', name: 'VSENSE', role: 'signal', type: 'input', function: 'Feedback voltage for the regulator', cite: c(3, 'VSENSE   4   I   Feedback voltage for the regulator.') },
    { package: P, number: '5', name: 'ENA', role: 'signal', type: 'input', function: 'On/off control; float to enable', cite: c(3, 'ENA   5   I   On/off control.') },
    { package: P, number: '6', name: 'GND', role: 'gnd', type: 'power_in', function: 'Ground; connect to PowerPAD', cite: c(3, 'GND   6   — Ground. Connect to PowerPAD.') },
    { package: P, number: '7', name: 'VIN', role: 'power', type: 'power_in', function: 'Input supply voltage', cite: c(3, 'Input supply voltage. Bypass VIN pin to GND pin') },
    { package: P, number: '8', name: 'PH', role: 'signal', type: 'output', function: 'Source of the high side power MOSFET', cite: c(3, 'PH   8   I   Source of the high side power MOSFET.') },
    { package: P, number: 'EP', name: 'PowerPAD', role: 'gnd', type: 'passive', function: 'Exposed pad; GND must connect to it', cite: c(3, 'GND pin must be connected to the exposed pad for proper operation.') },
  ],
  abs_max: [
    { parameter: 'Input voltage range', pins: 'VIN', min: -0.3, max: 40, unit: 'V', conditions: 'TPS5430', cite: c(4, 'VIN   –0.3   40(3)') },
    { parameter: 'Input voltage range', pins: 'ENA', min: -0.3, max: 7, unit: 'V', conditions: '', cite: c(4, 'ENA   –0.3   7') },
    { parameter: 'Input voltage range', pins: 'VSENSE', min: -0.3, max: 3, unit: 'V', conditions: '', cite: c(4, 'VSENSE   –0.3   3') },
    { parameter: 'Operating virtual junction temperature range', pins: '', min: -40, max: 150, unit: '°C', conditions: '', cite: c(4, 'Operating virtual junction temperature range   –40   150') },
  ],
  operating: [
    { parameter: 'Input voltage range', pins: 'VIN', min: 5.5, max: 36, unit: 'V', conditions: 'TPS5430', cite: c(4, 'TPS5430   5.5   36') },
  ],
  notes: ['GND pin must be connected to the exposed pad.'],
};

const stub: Provider = {
  name: 'stub',
  model: 'hand-written',
  async structured() { return tps5430 as never; },
};

const cacheDir = mkdtempSync(path.join(os.tmpdir(), 'chipsnitch-e2e-'));
const opts = { provider: stub, cacheDir, refresh: true };

const rec = await getPart('TPS5430', opts);
console.log(partToMarkdown(rec));
const sym = await checkSymbol('TPS5430', 'Regulator_Switching:TPS5430DDA', { ...opts, refresh: false });
console.log(JSON.stringify(sym, null, 2));
console.log(JSON.stringify({ pinout: toCopperheadPinout(rec, pickPackage(rec), 'docs/datasheets/TPS5430DDAR.pdf') }, null, 2));

const notFound = rec.verification.citations.checks.filter((x) => x.status === 'not_found');
if (notFound.length || !sym.ok || rec.verification.confidence < 0.95) {
  console.error('E2E FAILED', { notFound, symbolOk: sym.ok, confidence: rec.verification.confidence });
  process.exit(1);
}
console.error(`E2E OK: confidence ${rec.verification.confidence}, ${rec.verification.citations.verified}/${rec.verification.citations.total} citations, symbol check passed`);
