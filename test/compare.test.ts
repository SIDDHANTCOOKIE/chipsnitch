import { describe, expect, it } from 'vitest';
import { dropTiedPads, tiedPin } from '../src/pipeline.js';
import type { Finding, Pin } from '../src/schema.js';

const pin = (number: string, name: string, role: Pin['role']): Pin =>
  ({ package: 'SOT-223', number, name, role, type: 'power', function: name, cite: { page: 1, quote: name } }) as unknown as Pin;

// AMS1117 lists the SOT-223 tab as its own pin; MC33269 doesn't.
const ams = [pin('1', 'Ground/Adjust', 'gnd'), pin('2', 'VOUT', 'power'), pin('3', 'VIN', 'power'), pin('EP', 'VOUT', 'power')];
const mc = [pin('1', 'GND/ADJ', 'gnd'), pin('2', 'VOUT', 'power'), pin('3', 'VIN', 'power')];

describe('tabs tied to a numbered pin', () => {
  it('finds the pin a tab is tied to', () => {
    expect(tiedPin(ams[3]!, ams)?.number).toBe('2');
    expect(tiedPin(ams[1]!, ams)).toBeUndefined();
  });

  it('drops a tied tab the other part does not list, and notes it', () => {
    const findings: Finding[] = [];
    expect(dropTiedPads(ams, mc, 'AMS1117', 'MC33269', findings)).toHaveLength(3);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('info');
  });

  it('keeps a tab when the other part lists the same pad', () => {
    expect(dropTiedPads(ams, ams, 'A', 'B', [])).toHaveLength(4);
  });

  it('keeps an exposed pad that is not tied to any numbered pin', () => {
    const qfn = [pin('1', 'VIN', 'power'), pin('2', 'SW', 'signal'), pin('EP', 'GND', 'gnd')];
    expect(dropTiedPads(qfn, qfn.slice(0, 2), 'A', 'B', [])).toHaveLength(3);
  });
});

describe('soft role differences', async () => {
  const { softRoleDifference } = await import('../src/pipeline.js');
  const pin = (name: string, role: string, type = 'passive') => ({ package: 'SOIC-8', number: '4', name, role, type, function: name, cite: { page: 1, quote: name } }) as never;
  it('treats GND vs VEE as the same pin', () => expect(softRoleDifference(pin('GND', 'gnd'), pin('VEE', 'power'))).toBeTruthy());
  it('allows an output where the original has NC', () => expect(softRoleDifference(pin('NC', 'nc'), pin('ACT#', 'signal', 'output'))).toBeTruthy());
  it('keeps an input where the original has NC as an error', () => expect(softRoleDifference(pin('NC', 'nc'), pin('RST#', 'signal', 'input'))).toBeUndefined());
  it('keeps VCC vs GND as an error', () => expect(softRoleDifference(pin('GND', 'gnd'), pin('VCC', 'power'))).toBeUndefined());
});

describe('sameSignal', async () => {
  const { sameSignal } = await import('../src/pipeline.js');
  it('matches vendor aliases', () => {
    expect(sameSignal('DO (IO1)', 'SO(IO1)')).toBe(true);
    expect(sameSignal('D+', 'UD+')).toBe(true);
    expect(sameSignal('D–', 'UD-')).toBe(true);
  });
  it('keeps different jobs apart', () => {
    expect(sameSignal('RI', 'GPIO.0_CLK')).toBe(false);
    expect(sameSignal('GPIO.3', 'SUSPEND')).toBe(false);
    expect(sameSignal('D+', 'D-')).toBe(false);
  });
});

describe('sameSignal: unit order and regulator names', async () => {
  const { sameSignal } = await import('../src/pipeline.js');
  it.each([['1OUT', 'Out1'], ['1OUT', 'Output A'], ['2IN-', 'Inputs B -'], ['T2OUT', 'TOUT2'], ['R1IN', 'RIN1'], ['FB', 'VSENSE'], ['PH', 'SW'], ['BOOT', 'VBST']])('%s = %s', (a, b) => expect(sameSignal(a, b)).toBe(true));
  it.each([['1OUT', '2OUT'], ['1IN+', '1IN-'], ['B2', 'SDA_B'], ['T1OUT', 'R1OUT']])('%s != %s', (a, b) => expect(sameSignal(a, b)).toBe(false));
});
