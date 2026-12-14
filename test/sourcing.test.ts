import { afterEach, describe, expect, it, vi } from 'vitest';
import { availability } from '../src/sourcing.js';

const detail = (over: Record<string, unknown> = {}) => ({
  result: {
    productCode: 'C9864', productModel: 'TPS5430DDAR', brandNameEn: 'TI', encapStandard: 'SOIC-8-EP',
    stockNumber: 187258, productCycle: 'normal', smtLabel: 'BASE', minBuyNumber: 1, isPreSale: false,
    productPriceList: [{ ladder: 1, usdPrice: 0.5969 }, { ladder: 100, usdPrice: 0.3869 }],
    paramVOList: [{ paramNameEn: 'Output Current', paramValueEn: '3A' }],
    alternatePartList: [{ productCode: 'C114425', productModel: 'TPS5450DDAR' }],
    ...over,
  },
});

function stubLcsc(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
}

afterEach(() => vi.unstubAllGlobals());

describe('availability', () => {
  it('maps LCSC detail to stock, prices, lifecycle and alternates', async () => {
    stubLcsc(detail());
    const a = await availability('C9864');
    expect(a).toMatchObject({
      lcsc: 'C9864', mpn: 'TPS5430DDAR', stock: 187258, lifecycle: 'normal', jlcAssembly: 'basic',
      prices: [{ qty: 1, usd: 0.5969 }, { qty: 100, usd: 0.3869 }],
      parameters: { 'Output Current': '3A' },
      alternates: [{ lcsc: 'C114425', mpn: 'TPS5450DDAR' }],
      warnings: [],
    });
    expect(Date.parse(a.retrievedAt)).not.toBeNaN();
  });
  it('warns on no stock and a non-normal lifecycle', async () => {
    stubLcsc(detail({ stockNumber: 0, productCycle: 'discontinued', smtLabel: 'EXPAND' }));
    const a = await availability('C9864');
    expect(a.jlcAssembly).toBe('extended');
    expect(a.warnings).toHaveLength(2);
  });
  it('refuses a datasheet URL', async () => {
    await expect(availability('https://example.com/x.pdf')).rejects.toThrow(/MPN or an LCSC code/);
  });
});
