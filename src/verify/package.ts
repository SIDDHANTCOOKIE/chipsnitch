import type { Finding, Pin } from '../schema.js';

/**
 * Pin count from a package name, the way distributors and KiCad write them:
 * SOIC-8, SOIC-8-EP, QFN-32-EP(5x5), TSSOP-20, SOT-23-6, LQFP-48, DIP-8, HTSSOP-14.
 * Names without a count (SOT-23, SOT-223, TO-220) use a small table.
 */
const FIXED: Record<string, number> = {
  'SOT-23': 3, 'SOT23': 3, 'SOT-323': 3, 'SC-70': 3, 'SOT-523': 3, 'SOT-89': 3, 'SOT-223': 4,
  'TO-92': 3, 'TO-220': 3, 'TO-252': 3, 'DPAK': 3, 'D2PAK': 3, 'TO-263': 3, 'SMA': 2, 'SMB': 2, 'SMC': 2,
  'SOD-123': 2, 'SOD-323': 2, 'SOD-523': 2, '0402': 2, '0603': 2, '0805': 2, '1206': 2,
};

export interface PackageShape {
  count: number;
  exposedPad: boolean;
}

export function parsePackage(name: string): PackageShape | null {
  const s = name.toUpperCase().replace(/_/g, '-').trim();
  const exposedPad = /(^|[^A-Z])(EP|PAD|POWERPAD|THERMAL|PWP|-TP)([^A-Z]|$)/.test(s) || /WITH (THERMAL|EXPOSED)|POWERPAD/.test(s);
  for (const [k, v] of Object.entries(FIXED)) {
    if (s === k || s.startsWith(`${k} `) || s.startsWith(`${k}(`) || s === `${k}-3`) return { count: v, exposedPad };
  }
  // "8-Pin SOIC", "8 PIN"
  const pinWord = s.match(/(\d{1,4})\s*-?\s*(PIN|LEAD|BALL|PAD)S?\b/);
  if (pinWord) return { count: Number(pinWord[1]), exposedPad };
  // "SOIC-8", "QFN32", "SOT-23-6", "HTSSOP-14", "LQFP-48(7X7)"
  const m = s.match(/^[A-Z]{2,}[A-Z0-9]*?-?(\d{1,4})(?:-(\d{1,3}))?(?=$|[-( ]|EP)/);
  if (m) {
    const n = m[2] ?? m[1];
    if (/^SOT-?\d+$/.test(s.split(/[-( ]/).slice(0, 2).join('-')) && !m[2]) return null;
    return { count: Number(n), exposedPad };
  }
  return null;
}

function isExposed(p: Pin): boolean {
  return /^(EP|PAD|TP|EPAD|THERMAL|PowerPAD|GND_?PAD|\d+_?EP)$/i.test(p.number) || /powerpad|exposed|thermal pad/i.test(p.number);
}

/** Expand "2, 3" / "2-3" / "A1, A2" style numbers into one entry per pad. */
export function expandNumbers(n: string): string[] {
  const parts = n.split(/\s*[,;/]\s*|\s+and\s+/i).filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    const r = p.match(/^(\d+)\s*[-–~]\s*(\d+)$/);
    if (r && Number(r[2]) > Number(r[1]) && Number(r[2]) - Number(r[1]) < 512) {
      for (let i = Number(r[1]); i <= Number(r[2]); i++) out.push(String(i));
    } else out.push(p.trim());
  }
  return out;
}

/** Structural checks on one package's pin list: duplicates, gaps, count vs package. */
export function checkPinSet(pkg: string, expectedCount: number | null, pins: Pin[], atOf: (p: Pin) => string): Finding[] {
  const findings: Finding[] = [];
  const seen = new Map<string, Pin>();
  for (const p of pins) {
    for (const n of expandNumbers(p.number)) {
      const prev = seen.get(n.toUpperCase());
      if (prev && prev.name !== p.name) {
        findings.push({ severity: 'error', code: 'duplicate-pin', message: `${pkg}: pin ${n} is both ${prev.name} and ${p.name}`, at: atOf(p) });
      }
      seen.set(n.toUpperCase(), p);
    }
  }
  if (expectedCount === null) return findings;
  const electrical = new Set(pins.filter((p) => !isExposed(p)).flatMap((p) => expandNumbers(p.number).map((n) => n.toUpperCase())));
  const allNumeric = [...electrical].every((k) => /^\d+$/.test(k));
  if (allNumeric) {
    for (let i = 1; i <= expectedCount; i++) {
      if (!electrical.has(String(i))) findings.push({ severity: 'error', code: 'missing-pin', message: `${pkg}: pin ${i} of ${expectedCount} is not in the pin list` });
    }
    for (const k of electrical) {
      if (Number(k) > expectedCount) findings.push({ severity: 'error', code: 'extra-pin', message: `${pkg}: pin ${k} is beyond the package's ${expectedCount} pins` });
    }
  } else if (electrical.size !== expectedCount) {
    // Ball grids (A1, B2) and mixed numbering: only the count can be compared.
    findings.push({ severity: 'warning', code: 'pin-count', message: `${pkg}: ${electrical.size} pins listed, package has ${expectedCount}` });
  }
  return findings;
}
