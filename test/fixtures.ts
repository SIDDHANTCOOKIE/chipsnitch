import type { Extraction, PartRecord } from '../src/schema.js';

/** A made-up 8-pin buck regulator datasheet, two pages, laid out like extracted PDF text. */
export const PAGES = [
  `XB100 3-A Step-Down Converter
Pin Configuration and Functions
DDA Package
8-Pin SOIC with Thermal Pad
BOOT   1   O   Boost capacitor for the high-side FET gate driver.
NC   2, 3   —   Not connected internally.
VSENSE   4   I   Feedback voltage for the regulator.
ENA   5   I   On/off control. Float the pin to enable.
GND   6   —   Ground. Connect to PowerPAD.
VIN   7   —   Input supply voltage.
PH   8   I   Source of the high side power MOSFET.`,
  `Absolute Maximum Ratings
VIN   Input voltage range   –0.3   40   V
ENA   –0.3   7   V
TJ   Operating virtual junction temperature range   –40   150   °C
Recommended Operating Conditions
VIN Input voltage range   5.5   36   V`,
];

const c = (page: number, quote: string) => ({ page, quote });

export function extraction(): Extraction {
  return {
    manufacturer: 'Example Semi',
    mpn: 'XB100',
    description: '3-A step-down converter',
    packages: [{ name: 'SOIC-8 (DDA)', pin_count: 8, exposed_pad: true, cite: c(1, '8-Pin SOIC with Thermal Pad') }],
    pins: [
      { package: 'SOIC-8 (DDA)', number: '1', name: 'BOOT', role: 'signal', type: 'output', function: 'Boost cap', cite: c(1, 'BOOT 1 O Boost capacitor') },
      { package: 'SOIC-8 (DDA)', number: '2', name: 'NC', role: 'nc', type: 'no_connect', function: 'NC', cite: c(1, 'NC 2, 3 — Not connected internally.') },
      { package: 'SOIC-8 (DDA)', number: '3', name: 'NC', role: 'nc', type: 'no_connect', function: 'NC', cite: c(1, 'NC 2, 3 - Not connected internally.') },
      { package: 'SOIC-8 (DDA)', number: '4', name: 'VSENSE', role: 'signal', type: 'input', function: 'Feedback', cite: c(1, 'VSENSE 4 I Feedback voltage for the regulator.') },
      { package: 'SOIC-8 (DDA)', number: '5', name: 'ENA', role: 'signal', type: 'input', function: 'Enable', cite: c(1, 'ENA 5 I On/off control.') },
      { package: 'SOIC-8 (DDA)', number: '6', name: 'GND', role: 'gnd', type: 'power_in', function: 'Ground', cite: c(1, 'GND 6 — Ground.') },
      { package: 'SOIC-8 (DDA)', number: '7', name: 'VIN', role: 'power', type: 'power_in', function: 'Supply', cite: c(1, 'VIN 7 — Input supply voltage.') },
      { package: 'SOIC-8 (DDA)', number: '8', name: 'PH', role: 'signal', type: 'output', function: 'Switch node', cite: c(1, 'PH 8 I Source of the high side power MOSFET.') },
      { package: 'SOIC-8 (DDA)', number: 'EP', name: 'PowerPAD', role: 'gnd', type: 'passive', function: 'Thermal pad', cite: c(1, 'Ground. Connect to PowerPAD.') },
    ],
    abs_max: [
      { parameter: 'Input voltage range', pins: 'VIN', min: -0.3, max: 40, unit: 'V', conditions: '', cite: c(2, 'VIN Input voltage range -0.3 40 V') },
      { parameter: 'Input voltage range', pins: 'ENA', min: -0.3, max: 7, unit: 'V', conditions: '', cite: c(2, 'ENA –0.3 7 V') },
    ],
    operating: [
      { parameter: 'Input voltage range', pins: 'VIN', min: 5.5, max: 36, unit: 'V', conditions: '', cite: c(2, 'VIN Input voltage range 5.5 36 V') },
    ],
    notes: ['GND must connect to the exposed pad.'],
  };
}

export const SYMBOL = `(kicad_symbol_lib (version 20251024)
  (symbol "XB100DDA" (in_bom yes)
    (property "Footprint" "Package_SO:TI_SO-PowerPAD-8_ThermalVias" (at 0 0 0))
    (symbol "XB100DDA_0_1" (rectangle (start -7 6) (end 7 -6)))
    (symbol "XB100DDA_1_1"
      (pin input line (at 0 0 0) (length 2.54) (name "BOOT" (effects)) (number "1" (effects)))
      (pin no_connect line (at 0 0 0) (length 2.54) (name "NC" (effects)) (number "2" (effects)))
      (pin no_connect line (at 0 0 0) (length 2.54) (name "NC" (effects)) (number "3" (effects)))
      (pin input line (at 0 0 0) (length 2.54) (name "VSENSE" (effects)) (number "4" (effects)))
      (pin input line (at 0 0 0) (length 2.54) (name "ENA" (effects)) (number "5" (effects)))
      (pin power_in line (at 0 0 0) (length 2.54) (name "GND" (effects)) (number "6" (effects)))
      (pin power_in line (at 0 0 0) (length 2.54) (name "VIN" (effects)) (number "7" (effects)))
      (pin output line (at 0 0 0) (length 2.54) (name "PH" (effects)) (number "8" (effects)))
      (pin passive line (at 0 0 0) (length 2.54) (name "GND" (effects)) (number "9" (effects)))
    )
  )
)`;

export function record(x: Extraction, verification: PartRecord['verification']): PartRecord {
  return {
    schema: 'chipsnitch/part@1',
    ...x,
    source: { input: 'XB100', pdfPath: '/tmp/x.pdf', textPath: '/tmp/x.pdf.txt', sha256: 'ab'.repeat(32), pages: 2 },
    verification,
    extractedBy: { provider: 'test', model: 'none' },
    extractedAt: '2026-01-01T00:00:00.000Z',
  };
}
