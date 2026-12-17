import { describe, expect, it } from 'vitest';
import { rankCandidates, swapToMarkdown, type SwapCandidate } from '../src/swap.js';

const c = (mpn: string, verdict: SwapCandidate['verdict'], stock: number | null): SwapCandidate =>
  ({ mpn, lcsc: `C${mpn}`, verdict, stock, unitPrice: 0.1, lifecycle: 'normal', jlcAssembly: 'extended', findings: [] });

describe('swap ranking', () => {
  it('puts in-stock drop-ins first and incompatible parts last', () => {
    const ranked = rankCandidates([c('bad', 'not-compatible', 9999), c('out', 'drop-in', 0), c('good', 'drop-in', 50), c('scan', 'unreadable', 10), c('caveat', 'pin-compatible', 5)]);
    expect(ranked.map((x) => x.mpn)).toEqual(['good', 'out', 'caveat', 'scan', 'bad']);
  });

  it('renders a table with a reason for each verdict', () => {
    const md = swapToMarkdown({ part: 'X', mpn: 'X', lcsc: 'C1', stock: 0, retrievedAt: 'now', candidates: [{ ...c('bad', 'not-compatible', 1), findings: [{ severity: 'error', code: 'pin-role', message: 'pin 1: A vs GND' }] }] });
    expect(md).toContain('❌');
    expect(md).toContain('pin 1: A vs GND');
  });
});
