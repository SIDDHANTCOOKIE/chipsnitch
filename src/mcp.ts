import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ask, checkSymbol, compare, fetchDatasheet, getPart, pickPackage, type Options } from './pipeline.js';
import { renderPages, selectPages } from './pdf.js';
import type { PartRecord } from './schema.js';
import { availability } from './sourcing.js';
import { swap } from './swap.js';

const VERSION = '0.1.0';

/** A record without the per-citation check list, which is long and only useful for auditing. */
function compact(rec: PartRecord) {
  const { verification, ...rest } = rec;
  return { ...rest, verification: { confidence: verification.confidence, citations: { total: verification.citations.total, verified: verification.citations.verified }, findings: verification.findings } };
}

const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] });

const part = z.string().describe('Manufacturer part number (e.g. TPS5430DDAR), LCSC code (e.g. C9864), datasheet URL, or local PDF path');

export function buildServer(opts: Options = {}): McpServer {
  const server = new McpServer({ name: 'chipsnitch', version: VERSION });

  server.registerTool('get_part', {
    title: 'Get verified part data',
    description: 'Pinout (per package), absolute maximum ratings and operating conditions for an electronic part, extracted from its datasheet. Every fact cites a datasheet page and a quote that chipsnitch re-found in the PDF; check verification.confidence and verification.findings before trusting it.',
    inputSchema: { part, package: z.string().optional().describe('Only return pins for this package (e.g. "SOIC-8")'), refresh: z.boolean().optional() },
  }, async ({ part: p, package: pkg, refresh }) => {
    try {
      const rec = await getPart(p, { ...opts, ...(refresh ? { refresh } : {}) });
      const out = compact(rec);
      if (pkg) {
        const name = pickPackage(rec, pkg);
        out.pins = rec.pins.filter((x) => x.package === name);
      }
      return text(out);
    } catch (e) { return fail(e); }
  });

  server.registerTool('ask_datasheet', {
    title: 'Ask the datasheet',
    description: 'Answer a question about a part only from its datasheet (e.g. "max voltage on EN?", "which pin is the feedback input?", "recommended inductor?"), with page-cited quotes that are re-checked against the PDF.',
    inputSchema: { part, question: z.string() },
  }, async ({ part: p, question }) => {
    try { return text(await ask(p, question, opts)); } catch (e) { return fail(e); }
  });

  server.registerTool('check_symbol', {
    title: 'Check a KiCad symbol against the datasheet',
    description: 'Compare a KiCad symbol (pin numbers, names, roles) with the part\'s real pinout. symbol is "Library:Symbol" from the official KiCad library (e.g. "Regulator_Switching:TPS5430DDA") or "path/to/lib.kicad_sym:Symbol".',
    inputSchema: { part, symbol: z.string(), package: z.string().optional() },
  }, async ({ part: p, symbol, package: pkg }) => {
    try { return text(await checkSymbol(p, symbol, { ...opts, ...(pkg ? { package: pkg } : {}) })); } catch (e) { return fail(e); }
  });

  server.registerTool('compare_parts', {
    title: 'Is part B a drop-in for part A?',
    description: 'Compare two parts pin by pin (same package size, same pin roles) and by absolute maximum ratings. Verdict: drop-in, pin-compatible (check ratings), or not-compatible.',
    inputSchema: { a: part, b: part, package: z.string().optional() },
  }, async ({ a, b, package: pkg }) => {
    try { return text(await compare(a, b, { ...opts, ...(pkg ? { package: pkg } : {}) })); } catch (e) { return fail(e); }
  });

  server.registerTool('find_replacements', {
    title: 'Find a safe replacement part',
    description: 'For an out-of-stock or unwanted part: LCSC\'s listed alternates, each compared pin by pin and by absolute maximum ratings against the original\'s datasheet, ranked drop-in first and in stock first, with stock and price. Reads each new datasheet once (slow the first time). A verdict covers pins, package size and ratings, not every electrical difference.',
    inputSchema: { part: z.string().describe('Manufacturer part number or LCSC code (e.g. C9864)'), max: z.number().int().min(1).max(10).optional() },
  }, async ({ part: p, max }) => {
    try { return text(await swap(p, { ...opts, ...(max ? { max } : {}) })); } catch (e) { return fail(e); }
  });

  server.registerTool('part_availability', {
    title: 'Stock, price and lifecycle',
    description: 'Live LCSC/JLCPCB data for a part: units in stock, price breaks (USD), lifecycle, JLCPCB basic/extended assembly class, parametric attributes and listed alternates. No model is called; nothing is cached, and retrievedAt dates the snapshot. Alternates are not checked: use compare_parts before suggesting one.',
    inputSchema: { part: z.string().describe('Manufacturer part number or LCSC code (e.g. C9864)') },
  }, async ({ part: p }) => {
    try { return text(await availability(p)); } catch (e) { return fail(e); }
  });

  server.registerTool('datasheet_text', {
    title: 'Datasheet text (no model)',
    description: 'Fetch a part\'s datasheet and return its text with "=== page N ===" markers, for reading it yourself. No model is called. By default returns the first pages plus pin and ratings tables; pass pages for specific ones.',
    inputSchema: { part, pages: z.array(z.number().int().positive()).optional().describe('1-based page numbers') },
  }, async ({ part: p, pages }) => {
    try {
      const prep = await fetchDatasheet(p, opts);
      const idx = pages?.length ? pages.map((n) => n - 1).filter((i) => i < prep.text.pages.length) : selectPages(prep.text, 8, 120_000);
      return text(`${prep.source.url ?? prep.source.input}: ${prep.text.pages.length} pages\n\n${renderPages(prep.text, idx)}`);
    } catch (e) { return fail(e); }
  });

  return server;
}

export async function serveStdio(opts: Options = {}): Promise<void> {
  // stdout carries the protocol: send any stray logging to stderr.
  console.log = (...a: unknown[]) => console.error(...a);
  await buildServer(opts).connect(new StdioServerTransport());
}
