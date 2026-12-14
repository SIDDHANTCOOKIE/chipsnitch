import { describe, expect, it } from 'vitest';
import { checkCitation, matchOnPage, normalize } from '../src/verify/citations.js';
import { checkPinSet, expandNumbers, parsePackage } from '../src/verify/package.js';
import { tiesNameToNumber, verifyExtraction } from '../src/verify/index.js';
import { PAGES, extraction } from './fixtures.js';

describe('citations', () => {
  it('normalizes dashes, micro signs and spacing', () => {
    expect(normalize('–0.3  V  10 µF')).toBe('-0.3 v 10 uf');
  });
  it('finds an exact quote on its page', () => {
    expect(matchOnPage('VSENSE 4 I Feedback voltage', PAGES[0]!)).toBe('exact');
  });
  it('accepts a quote whose columns were spaced differently', () => {
    expect(matchOnPage('VIN Input voltage range -0.3 40 V', PAGES[1]!)).toBe('exact');
  });
  it('reports the right page when the model cites the wrong one', () => {
    const r = checkCitation({ page: 1, quote: 'ENA –0.3 7 V' }, PAGES, 'x');
    expect(r).toMatchObject({ status: 'wrong_page', foundOnPage: 2 });
  });
  it('rejects a quote that is not in the datasheet', () => {
    expect(checkCitation({ page: 1, quote: 'VIN 7 Must be tied to 3.3 V' }, PAGES, 'x').status).toBe('not_found');
  });
});

describe('packages', () => {
  it.each([
    ['SOIC-8', 8, false], ['SOIC-8-EP', 8, true], ['QFN-32-EP(5x5)', 32, true], ['SOT-23-6', 6, false],
    ['SOT-23', 3, false], ['LQFP-48(7x7)', 48, false], ['8-Pin SOIC with Thermal Pad', 8, true], ['HTSSOP-14', 14, false],
  ])('%s has %i pins (exposed pad %s)', (name, count, ep) => {
    expect(parsePackage(name)).toEqual({ count, exposedPad: ep });
  });
  it('expands grouped pin numbers', () => {
    expect(expandNumbers('2, 3')).toEqual(['2', '3']);
    expect(expandNumbers('10-12')).toEqual(['10', '11', '12']);
    expect(expandNumbers('A1')).toEqual(['A1']);
  });
  it('flags a missing pin and a duplicate', () => {
    const x = extraction();
    const pins = x.pins.filter((p) => p.number !== '5');
    pins.push({ ...pins[0]!, name: 'OTHER' });
    const codes = checkPinSet('SOIC-8', 8, pins, () => 'p').map((f) => f.code);
    expect(codes).toContain('missing-pin');
    expect(codes).toContain('duplicate-pin');
  });
});

describe('verifyExtraction', () => {
  it('scores a correct extraction near 1 with no errors', () => {
    const v = verifyExtraction(extraction(), PAGES, 'SOIC-8-EP');
    expect(v.findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(v.citations.verified).toBe(v.citations.total);
    expect(v.confidence).toBeGreaterThan(0.95);
  });
  it('drops confidence for an invented pin and an unfound quote', () => {
    const x = extraction();
    x.pins[3] = { ...x.pins[3]!, number: '9', cite: { page: 1, quote: 'VSENSE 9 I Made-up row' } };
    const v = verifyExtraction(x, PAGES);
    const codes = v.findings.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['missing-pin', 'extra-pin', 'citation-not-found']));
    expect(v.confidence).toBeLessThan(0.7);
  });
  it('warns when the supplier package size matches no extracted package', () => {
    const v = verifyExtraction(extraction(), PAGES, 'QFN-16');
    expect(v.findings.map((f) => f.code)).toContain('supplier-package');
  });
});

describe('pin-number proof', () => {
  const pin = (number: string, name: string, quote: string) => ({ ...extraction().pins[0]!, number, name, cite: { page: 1, quote } });
  it('accepts a pin-table row', () => {
    expect(tiesNameToNumber(pin('4', 'VSENSE', 'VSENSE   4   I   Feedback voltage'))).toBe(true);
    expect(tiesNameToNumber(pin('3', 'NC', 'NC   2, 3   Not connected internally.'))).toBe(true);
  });
  it('flags quotes taken from a pinout drawing', () => {
    expect(tiesNameToNumber(pin('2', 'Input', 'Input'))).toBe(false);
    expect(tiesNameToNumber(pin('3', 'Output', 'GND   Output'))).toBe(false);
  });
});
