import { describe, expect, it } from 'vitest';
import { compareWithSymbol, namesAgree, readSymbols, symbolRole } from '../src/verify/kicad.js';
import { toCopperheadPinout } from '../src/export/copperhead.js';
import { partToMarkdown } from '../src/export/markdown.js';
import { fromCompanionText, rowsFromRuns, selectPages, toCompanionText } from '../src/pdf.js';
import { verifyExtraction } from '../src/verify/index.js';
import { PAGES, SYMBOL, extraction, record } from './fixtures.js';

describe('KiCad symbols', () => {
  const [sym] = readSymbols(SYMBOL);
  it('reads pins from unit sub-symbols and the footprint property', () => {
    expect(sym!.name).toBe('XB100DDA');
    expect(sym!.pins).toHaveLength(9);
    expect(sym!.footprint).toBe('Package_SO:TI_SO-PowerPAD-8_ThermalVias');
  });
  it('matches the datasheet pinout', () => {
    const x = extraction();
    const findings = compareWithSymbol(x.pins, sym!, () => 'p');
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
  });
  it('catches a symbol with two pins swapped', () => {
    const swapped = SYMBOL.replace('(name "VSENSE" (effects)) (number "4"', '(name "VSENSE" (effects)) (number "5"')
      .replace('(name "ENA" (effects)) (number "5"', '(name "ENA" (effects)) (number "4"');
    const f = compareWithSymbol(extraction().pins, readSymbols(swapped)[0]!, () => 'p');
    expect(f.filter((x) => x.code === 'symbol-name-mismatch')).toHaveLength(2);
  });
  it('compares names loosely', () => {
    expect(namesAgree('~{RESET}', 'RESET')).toBe(true);
    expect(namesAgree('PB0/MOSI', 'MOSI')).toBe(true);
    expect(namesAgree('VIN', 'GND')).toBe(false);
  });
  it('accepts abbreviations, supply aliases and unit pin names', () => {
    expect(namesAgree('RESET', '~{RST}')).toBe(true);
    expect(namesAgree('Ground/Adjust', 'GND')).toBe(true);
    expect(namesAgree('1IN+', '+')).toBe(true);
    expect(namesAgree('GND', 'V-')).toBe(true);
    expect(namesAgree('VCC', 'V+')).toBe(true);
    expect(namesAgree('nSLEEP', '~{SLEEP}')).toBe(true);
    expect(namesAgree('QSPI_CSn', '~{QSPI_CS}')).toBe(true);
    expect(namesAgree('VCC+', 'V+')).toBe(true);
  });
  it('still rejects different pins', () => {
    for (const [a, b] of [['SDA', 'SCL'], ['CS', 'CLK'], ['VCC', 'GND'], ['1IN+', '-'], ['MISO', 'MOSI'], ['RES', 'GND'], ['TXD', 'RXD']]) {
      expect(namesAgree(a!, b!), `${a} vs ${b}`).toBe(false);
    }
  });
  it('derives roles the way copperhead #589 does', () => {
    expect(symbolRole({ name: 'GND', type: 'power_in', number: '6', unit: 1 })).toBe('gnd');
    expect(symbolRole({ name: 'VDD', type: 'passive', number: '1', unit: 1 })).toBe('signal');
    expect(symbolRole({ name: 'VDD', type: 'power_in', number: '1', unit: 1 })).toBe('power');
    expect(symbolRole({ name: '1', type: 'passive', number: '1', unit: 1 })).toBeNull();
    expect(symbolRole({ name: 'G', type: 'input', number: '1', unit: 1 })).toBe('signal');
    expect(symbolRole({ name: 'PGND1', type: 'passive', number: '3', unit: 1 })).toBe('gnd');
  });
});

describe('exports', () => {
  const x = extraction();
  const rec = record(x, verifyExtraction(x, PAGES));
  it('writes the copperhead #589 pinout record, numbered pads only', () => {
    const out = toCopperheadPinout(rec, 'SOIC-8 (DDA)', 'docs/datasheets/XB100.pdf');
    expect(Object.keys(out.pads)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(out.pads['6']).toEqual({ role: 'gnd', name: 'GND' });
    expect(out.source.file).toBe('docs/datasheets/XB100.pdf');
    expect(PAGES[out.source.page - 1]).toContain(out.source.quote.split(' ')[0]);
  });
  it('renders markdown with a confidence line and a pin table', () => {
    const md = partToMarkdown(rec);
    expect(md).toContain('Confidence **');
    expect(md).toContain('| 4 | VSENSE | signal |');
  });
});

describe('pdf text', () => {
  it('rebuilds table rows from positioned runs', () => {
    const rows = rowsFromRuns([
      { x: 200, y: 700, w: 10, h: 9, s: 'O' }, { x: 10, y: 700.4, w: 30, h: 9, s: 'BOOT' }, { x: 100, y: 699.8, w: 5, h: 9, s: '1' },
      { x: 10, y: 680, w: 30, h: 9, s: 'NC' },
    ]);
    expect(rows).toEqual(['BOOT   1   O', 'NC']);
  });
  it('round-trips the companion text file', () => {
    expect(fromCompanionText(toCompanionText({ pages: PAGES })).pages).toEqual(PAGES);
  });
  it('selects the first pages plus later pin and ratings tables', () => {
    const pages = Array.from({ length: 30 }, (_, i) => `filler ${i}`);
    pages[20] = 'Absolute Maximum Ratings';
    expect(selectPages({ pages }, 3)).toEqual([0, 1, 2, 20]);
  });
});
