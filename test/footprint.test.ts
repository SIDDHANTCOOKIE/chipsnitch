import { describe, expect, it } from 'vitest';
import { compareFootprint, readFootprint } from '../src/verify/footprint.js';
import type { Pin } from '../src/schema.js';

const pin = (number: string, name: string): Pin => ({ package: 'SOIC-8', number, name, role: 'signal', type: 'io', function: name, cite: { page: 1, quote: name } }) as unknown as Pin;
const SOIC8_EP = '(footprint "SOIC-8-1EP_3.9x4.9mm" ' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `(pad "${n}" smd rect (at 0 0) (size 1 1))`).join(' ') + ' (pad "" np_thru_hole circle (at 0 0))';
const SOIC8 = '(footprint "SOIC-8_3.9x4.9mm" ' + [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `(pad "${n}" smd rect (at 0 0))`).join(' ') + ')';
const eight = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => pin(String(n), `P${n}`));

describe('footprint check', () => {
  it('reads numbered pads and skips mounting holes', () => {
    expect(readFootprint(SOIC8_EP)).toEqual({ name: 'SOIC-8-1EP_3.9x4.9mm', pads: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] });
  });
  it('accepts KiCad numbering the exposed pad N+1', () => {
    expect(compareFootprint([...eight, pin('EP', 'GND')], readFootprint(SOIC8_EP))).toEqual([]);
  });
  it('warns when the datasheet has an exposed pad and the footprint has none', () => {
    const f = compareFootprint([...eight, pin('EP', 'GND')], readFootprint(SOIC8));
    expect(f.map((x) => x.code)).toEqual(['pad-ep-missing']);
  });
  it('errors on a pad the part does not have, and on a pin with no pad', () => {
    expect(compareFootprint(eight, readFootprint(SOIC8_EP)).map((x) => x.code)).toEqual(['pad-extra']);
    expect(compareFootprint([...eight, pin('9', 'X'), pin('10', 'Y')], readFootprint(SOIC8_EP)).map((x) => x.code)).toEqual(['pad-missing']);
  });
});

describe('footprint check: tabs and wrong packages', () => {
  const three = [pin('1', 'GND'), pin('2', 'VOUT'), pin('3', 'VIN'), pin('TAB', 'VOUT')];
  it('accepts a tab tied to pin 2 on a 3-pad footprint', () => {
    expect(compareFootprint(three, { name: 'SOT-223-3_TabPin2', pads: ['1', '2', '3'] })).toEqual([]);
  });
  it('rejects a 5-pad footprint for a 3-pin part, even when the part has a tab', () => {
    expect(compareFootprint(three, { name: 'SOT-23-5', pads: ['1', '2', '3', '4', '5'] }).map((x) => x.code)).toEqual(['pad-extra', 'pad-extra']);
  });
});
