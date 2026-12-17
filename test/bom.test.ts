import { describe, expect, it } from 'vitest';
import { parseBom, splitRow } from '../src/bom.js';

describe('BOM parsing', () => {
  it('reads a JLCPCB-style BOM, preferring the LCSC code', () => {
    const rows = parseBom('Comment,Designator,Footprint,LCSC Part #\n10uF,"C1,C2",0805,C15850\nTPS5430,U1,SOIC-8,C9864\n');
    expect(rows).toEqual([
      { part: 'C15850', quantity: 2, designators: 'C1,C2', row: 2 },
      { part: 'C9864', quantity: 1, designators: 'U1', row: 3 },
    ]);
  });

  it('falls back to the MPN and an explicit quantity', () => {
    const rows = parseBom('Reference\tQty\tManufacturer Part Number\nR1 R2 R3\t3\tRC0603FR-0710KL\n');
    expect(rows[0]).toMatchObject({ part: 'RC0603FR-0710KL', quantity: 3 });
  });

  it('rejects a file without a part column', () => {
    expect(() => parseBom('Value,Footprint\n10k,0603\n')).toThrow(/no LCSC or MPN column/);
  });

  it('splits quoted cells', () => {
    expect(splitRow('a,"b,c","d ""e"""', ',')).toEqual(['a', 'b,c', 'd "e"']);
  });
});
