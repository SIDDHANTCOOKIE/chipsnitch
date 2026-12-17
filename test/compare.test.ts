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
