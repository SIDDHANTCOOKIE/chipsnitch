import { z } from 'zod';

/** Where a fact came from: 1-based PDF page index and a short verbatim quote from that page. */
export const Citation = z.object({
  page: z.number().int().describe('1-based index of the PDF page (not the printed page label)'),
  quote: z.string().describe('Short text copied exactly from that page (5-120 characters) that states this fact'),
});
export type Citation = z.infer<typeof Citation>;

/** Electrical role, the same four roles copperhead's datasheet pinout check (PR #589) compares. */
export const PinRole = z.enum(['signal', 'gnd', 'power', 'nc']);
export type PinRole = z.infer<typeof PinRole>;

export const PinType = z.enum([
  'input', 'output', 'bidirectional', 'open_drain', 'power_in', 'power_out', 'passive', 'analog', 'no_connect', 'unknown',
]);
export type PinType = z.infer<typeof PinType>;

export const Pin = z.object({
  package: z.string().describe('Package this pin numbering belongs to, exactly as named in packages[]'),
  number: z.string().describe('Pin or pad number/ball as printed, e.g. "1", "A3", "EP"'),
  name: z.string().describe('Pin name as printed, e.g. "VIN", "PB0/MOSI"'),
  role: PinRole,
  type: PinType,
  function: z.string().describe('One-line description of what the pin does'),
  cite: Citation,
});
export type Pin = z.infer<typeof Pin>;

export const Package = z.object({
  name: z.string().describe('Package name as the datasheet gives it, e.g. "SOIC-8 (DDA) with PowerPAD"'),
  pin_count: z.number().int().describe('Number of numbered pins/pads, excluding a separate exposed pad'),
  exposed_pad: z.boolean().describe('True if the package has an exposed/thermal pad'),
  cite: Citation,
});
export type Package = z.infer<typeof Package>;

export const Rating = z.object({
  parameter: z.string().describe('What is limited, e.g. "Input voltage", "Junction temperature"'),
  pins: z.string().describe('Pin(s) the limit applies to, or "" if not pin-specific'),
  min: z.number().nullable(),
  max: z.number().nullable(),
  unit: z.string().describe('SI unit as printed, e.g. "V", "mA", "°C"'),
  conditions: z.string().describe('Test conditions, or ""'),
  cite: Citation,
});
export type Rating = z.infer<typeof Rating>;

/** What the model extracts from a datasheet. */
export const Extraction = z.object({
  manufacturer: z.string(),
  mpn: z.string().describe('Primary orderable part number or family the datasheet covers'),
  description: z.string().describe('One-sentence summary of the part'),
  packages: z.array(Package),
  pins: z.array(Pin),
  abs_max: z.array(Rating).describe('Absolute maximum ratings'),
  operating: z.array(Rating).describe('Recommended operating conditions'),
  notes: z.array(z.string()).describe('Caveats a designer must know (e.g. exposed pad must connect to GND)'),
});
export type Extraction = z.infer<typeof Extraction>;

/** What the model returns for a free-form datasheet question. */
export const Answer = z.object({
  found: z.boolean().describe('False if the datasheet does not answer the question'),
  answer: z.string(),
  citations: z.array(Citation),
});
export type Answer = z.infer<typeof Answer>;

export type Severity = 'error' | 'warning' | 'info';

export interface Finding {
  severity: Severity;
  code: string;
  message: string;
  /** Path into the record, e.g. "pins[3]" or "abs_max[0]". */
  at?: string;
}

export type CitationStatus = 'exact' | 'fuzzy' | 'wrong_page' | 'not_found';

export interface CitationCheck {
  at: string;
  page: number;
  status: CitationStatus;
  /** When status is wrong_page: the page the quote was actually found on. */
  foundOnPage?: number;
}

export interface Verification {
  /** 0..1: share of facts whose citation re-checks, minus penalties for structural errors. */
  confidence: number;
  citations: { total: number; verified: number; checks: CitationCheck[] };
  findings: Finding[];
}

export interface SourceInfo {
  input: string;
  url?: string;
  lcsc?: string;
  supplierPackage?: string;
  supplierManufacturer?: string;
  pdfPath: string;
  textPath: string;
  sha256: string;
  pages: number;
  /** 'ocr' when the PDF had no text layer and the text was read from page images. */
  textSource?: 'ocr';
}

/** A verified part record: what every door (library, CLI, MCP) returns. */
export interface PartRecord extends Extraction {
  schema: 'chipsnitch/part@1';
  source: SourceInfo;
  verification: Verification;
  extractedBy: { provider: string; model: string };
  extractedAt: string;
}

export interface AnswerRecord extends Answer {
  question: string;
  source: SourceInfo;
  citationChecks: CitationCheck[];
}
