import { classifyInput, lcscDetail, lcscForMpn, ResolveError } from './resolve.js';

/**
 * Can I buy it? Stock, price breaks, lifecycle and alternates from LCSC.
 *
 * Never cached: stock moves daily. Every result carries `retrievedAt`, so a caller
 * that wants a reproducible record (e.g. a design's constraints file) stores the
 * snapshot and judges its staleness itself.
 */
export interface Availability {
  source: 'lcsc';
  retrievedAt: string;
  lcsc: string;
  mpn: string;
  manufacturer?: string;
  package?: string;
  description?: string;
  url: string;
  /** Units in stock at LCSC. */
  stock: number;
  /** LCSC's lifecycle field as given (e.g. "normal"); anything else deserves a look. */
  lifecycle: string;
  /** JLCPCB assembly class: basic parts carry no setup fee, extended ones do. */
  jlcAssembly: 'basic' | 'extended' | 'unknown';
  minOrder: number;
  /** Price breaks in USD. */
  prices: { qty: number; usd: number }[];
  /** Parametric attributes as LCSC lists them (Output Current: 3A, ...). */
  parameters: Record<string, string>;
  /** Parts LCSC lists as alternates. Not checked for compatibility: run compare on them. */
  alternates: { lcsc: string; mpn: string }[];
  /** Plain-language flags: out of stock, not normal lifecycle, pre-sale. */
  warnings: string[];
}

interface LcscFull {
  productCode?: string; productModel?: string; brandNameEn?: string; encapStandard?: string; productIntroEn?: string;
  stockNumber?: number; productCycle?: string; smtLabel?: string; minBuyNumber?: number; isPreSale?: boolean;
  productPriceList?: { ladder?: number; usdPrice?: number }[] | null;
  paramVOList?: { paramNameEn?: string; paramValueEn?: string }[] | null;
  alternatePartList?: { productCode?: string; productModel?: string }[] | null;
}

export async function availability(input: string): Promise<Availability> {
  const kind = classifyInput(input);
  if (kind === 'url' || kind === 'file') throw new ResolveError('availability needs an MPN or an LCSC code, not a datasheet');
  let code = input.trim().toUpperCase();
  if (kind === 'mpn') {
    const hit = await lcscForMpn(input);
    if (!hit) throw new ResolveError(`could not find "${input}" on LCSC/JLCPCB`);
    code = hit.lcsc;
  }
  const d = (await lcscDetail(code)) as LcscFull;
  const stock = d.stockNumber ?? 0;
  const lifecycle = d.productCycle ?? 'unknown';
  const warnings: string[] = [];
  if (stock === 0) warnings.push('out of stock at LCSC');
  if (lifecycle !== 'normal') warnings.push(`LCSC lifecycle is "${lifecycle}": check the manufacturer's status before designing it in`);
  if (d.isPreSale) warnings.push('pre-sale: not shipping yet');
  return {
    source: 'lcsc',
    retrievedAt: new Date().toISOString(),
    lcsc: code,
    mpn: d.productModel ?? input,
    ...(d.brandNameEn ? { manufacturer: d.brandNameEn } : {}),
    ...(d.encapStandard ? { package: d.encapStandard } : {}),
    ...(d.productIntroEn ? { description: d.productIntroEn } : {}),
    url: `https://www.lcsc.com/product-detail/${code}.html`,
    stock,
    lifecycle,
    jlcAssembly: d.smtLabel === 'BASE' ? 'basic' : d.smtLabel === 'EXPAND' ? 'extended' : 'unknown',
    minOrder: d.minBuyNumber ?? 1,
    prices: (d.productPriceList ?? []).filter((p) => p.ladder && p.usdPrice).map((p) => ({ qty: p.ladder!, usd: p.usdPrice! })),
    parameters: Object.fromEntries((d.paramVOList ?? []).filter((p) => p.paramNameEn && p.paramValueEn).map((p) => [p.paramNameEn!, p.paramValueEn!])),
    alternates: (d.alternatePartList ?? []).filter((a) => a.productCode && a.productModel).map((a) => ({ lcsc: a.productCode!, mpn: a.productModel! })),
    warnings,
  };
}
