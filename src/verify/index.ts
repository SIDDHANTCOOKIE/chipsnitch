import type { CitationCheck, Extraction, Finding, Pin, Verification } from '../schema.js';
import { checkCitation, isVerified } from './citations.js';
import { checkPinSet, parsePackage } from './package.js';

/**
 * Re-check an extraction against the PDF text it came from. Nothing here calls a
 * model: the same inputs always give the same verdict, so anyone can re-run it.
 */
export function verifyExtraction(x: Extraction, pages: string[], supplierPackage?: string): Verification {
  const checks: CitationCheck[] = [];
  const findings: Finding[] = [];

  const cite = (at: string, c: { page: number; quote: string }) => {
    const r = checkCitation(c, pages, at);
    checks.push(r);
    if (r.status === 'wrong_page') {
      findings.push({ severity: 'info', code: 'citation-page', message: `${at}: quote is on page ${r.foundOnPage}, not ${r.page}`, at });
    } else if (r.status === 'not_found') {
      findings.push({ severity: 'warning', code: 'citation-not-found', message: `${at}: quote "${c.quote.slice(0, 60)}" is not in the datasheet text`, at });
    }
  };
  x.packages.forEach((p, i) => cite(`packages[${i}]`, p.cite));
  x.pins.forEach((p, i) => cite(`pins[${i}]`, p.cite));
  x.abs_max.forEach((r, i) => cite(`abs_max[${i}]`, r.cite));
  x.operating.forEach((r, i) => cite(`operating[${i}]`, r.cite));

  const idx = new Map<Pin, number>(x.pins.map((p, i) => [p, i]));
  const atOf = (p: Pin) => `pins[${idx.get(p)}]`;
  const byPkg = new Map<string, Pin[]>();
  for (const p of x.pins) byPkg.set(p.package, [...(byPkg.get(p.package) ?? []), p]);

  if (!x.pins.length) findings.push({ severity: 'error', code: 'no-pins', message: 'no pins were extracted' });
  for (const [name, pins] of byPkg) {
    const declared = x.packages.find((p) => p.name === name);
    if (!declared) findings.push({ severity: 'warning', code: 'unknown-package', message: `pins reference package "${name}", which is not in packages[]` });
    const count = declared?.pin_count ?? parsePackage(name)?.count ?? null;
    findings.push(...checkPinSet(name, count, pins, atOf));
    const fromName = parsePackage(name);
    if (declared && fromName && fromName.count !== declared.pin_count) {
      findings.push({ severity: 'warning', code: 'package-count', message: `package "${name}" reads as ${fromName.count} pins but is declared with ${declared.pin_count}` });
    }
  }

  if (supplierPackage) {
    const sup = parsePackage(supplierPackage);
    if (sup && !x.packages.some((p) => p.pin_count === sup.count)) {
      findings.push({ severity: 'warning', code: 'supplier-package', message: `supplier lists ${supplierPackage} (${sup.count} pins), but no extracted package has ${sup.count} pins` });
    }
  }

  for (const r of [...x.abs_max, ...x.operating]) {
    if (r.min !== null && r.max !== null && r.min > r.max) {
      findings.push({ severity: 'error', code: 'rating-range', message: `${r.parameter}: min ${r.min} > max ${r.max}` });
    }
  }

  const verified = checks.filter((c) => isVerified(c.status)).length;
  const base = checks.length ? verified / checks.length : 0;
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning' && f.code !== 'citation-not-found').length;
  const confidence = Math.max(0, Math.min(1, base - 0.15 * errors - 0.03 * warnings));
  return { confidence: Math.round(confidence * 1000) / 1000, citations: { total: checks.length, verified, checks }, findings };
}
