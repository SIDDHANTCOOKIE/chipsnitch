#!/usr/bin/env node
import { parseArgs } from 'node:util';
import path from 'node:path';
import { ask, checkFootprint, checkSymbol, compare, exportDatasheet, fetchDatasheet, getPart, pickPackage, type Options } from './pipeline.js';
import { toCopperheadPinout } from './export/copperhead.js';
import { answerToMarkdown, availabilityToMarkdown, comparisonToMarkdown, partToMarkdown, symbolCheckToMarkdown } from './export/markdown.js';
import { availability } from './sourcing.js';
import { swap, swapToMarkdown } from './swap.js';
import { checkBom, bomToMarkdown } from './bom.js';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
import { renderPages, selectPages } from './pdf.js';
import { cacheRoot } from './cache.js';

const HELP = `chipsnitch: verified part data from datasheets, for people and design agents

Usage:
  chipsnitch get <part>                  pinout + ratings, every fact cited and re-checked
  chipsnitch ask <part> "<question>"     answer from the datasheet, with page quotes
  chipsnitch check-symbol <part> <sym>   compare a KiCad symbol with the real pinout
                                       <sym> = Library:Symbol | file.kicad_sym[:Symbol]
  chipsnitch check-footprint <part> <fp>  do a KiCad footprint's pads match the datasheet's pins?
                                       <fp> = Library:Footprint | file.kicad_mod
  chipsnitch compare <partA> <partB>     is B a drop-in replacement for A?
  chipsnitch stock <part>                stock, price breaks, lifecycle, alternates (no model)
  chipsnitch swap <part> [--max 5]       find a replacement: LCSC's alternates, each checked pin by pin
  chipsnitch bom <file.csv> [--boards N] stock and lifecycle for every BOM line (no model)
  chipsnitch text <part> [--pages 3,4]   datasheet text with page markers (no model)
  chipsnitch mcp                         run as an MCP server over stdio
  chipsnitch cache                       print the cache directory

<part> is an MPN (TPS5430DDAR), an LCSC code (C9864), a datasheet URL, or a PDF path.

Options:
  --format json|md|copperhead   output format (default: md on a terminal, json when piped)
  --package <name>              package to use (e.g. SOIC-8) when the part has several
  --out <dir>                   with --format copperhead: copy the datasheet and its .txt here
  --provider anthropic|claude-code   model access (default: API key if set, else the claude CLI)
  --model <id>                  model id (default: claude-opus-5-5 / opus)
  --refresh                     ignore the cached record and extract again
  --min-confidence <0..1>       exit 2 if the record's confidence is below this
  --cache <dir>                 cache directory (default: ${cacheRoot()})

Exit codes: 0 ok, 1 error, failed check, out of stock or no in-stock drop-in (swap), BOM problems (bom), 2 below --min-confidence.`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string' },
      package: { type: 'string' },
      out: { type: 'string' },
      provider: { type: 'string' },
      model: { type: 'string' },
      refresh: { type: 'boolean' },
      pages: { type: 'string' },
      'min-confidence': { type: 'string' },
      cache: { type: 'string' },
      max: { type: 'string' },
      boards: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [cmd, ...args] = positionals;
  if (values.version) { console.log(version); return 0; }
  if (values.help || !cmd) { console.log(HELP); return cmd || values.help ? 0 : 1; }

  const opts: Options = {
    ...(values.provider ? { provider: values.provider } : {}),
    ...(values.model ? { model: values.model } : {}),
    ...(values.refresh ? { refresh: true } : {}),
    ...(values.cache ? { cacheDir: values.cache } : {}),
  };
  const format = values.format ?? (process.stdout.isTTY ? 'md' : 'json');
  const print = (md: string, json: unknown) => console.log(format === 'md' ? md : JSON.stringify(json, null, 2));
  const need = (n: number, usage: string) => { if (args.length < n) throw new Error(`usage: chipsnitch ${usage}`); };

  switch (cmd) {
    case 'get': {
      need(1, 'get <part>');
      const rec = await getPart(args[0]!, opts);
      if (format === 'copperhead') {
        const pkg = pickPackage(rec, values.package);
        let file = path.relative(process.cwd(), rec.source.pdfPath);
        if (values.out) file = path.relative(process.cwd(), (await exportDatasheet(rec, values.out)).pdf);
        console.log(JSON.stringify({ pinout: toCopperheadPinout(rec, pkg, file) }, null, 2));
      } else print(partToMarkdown(rec), rec);
      const min = values['min-confidence'] ? Number(values['min-confidence']) : undefined;
      if (min !== undefined && rec.verification.confidence < min) {
        console.error(`confidence ${rec.verification.confidence} is below ${min}`);
        return 2;
      }
      return 0;
    }
    case 'ask': {
      need(2, 'ask <part> "<question>"');
      const a = await ask(args[0]!, args.slice(1).join(' '), opts);
      print(answerToMarkdown(a), a);
      return a.found ? 0 : 1;
    }
    case 'check-symbol': {
      need(2, 'check-symbol <part> <Library:Symbol | file.kicad_sym[:Symbol]>');
      const r = await checkSymbol(args[0]!, args[1]!, { ...opts, ...(values.package ? { package: values.package } : {}) });
      print(symbolCheckToMarkdown(r), r);
      return r.ok ? 0 : 1;
    }
    case 'check-footprint': {
      need(2, 'check-footprint <part> <Library:Footprint | file.kicad_mod>');
      const r = await checkFootprint(args[0]!, args[1]!, { ...opts, ...(values.package ? { package: values.package } : {}) });
      const md = [`## ${r.part} (${r.package ?? '?'}) vs ${r.footprint.name}: ${r.ok ? 'pads match' : 'MISMATCH'}`, '', ...(r.findings.length ? r.findings.map((f) => `- ${f.severity === 'error' ? '✗' : '!'} ${f.code}: ${f.message}`) : ['Every datasheet pin has a pad, and every pad is a datasheet pin.']), '', 'Checks pad numbers only, not pad size, pitch or position.'].join('\n');
      print(md, r);
      return r.ok ? 0 : 1;
    }
    case 'compare': {
      need(2, 'compare <partA> <partB>');
      const c = await compare(args[0]!, args[1]!, { ...opts, ...(values.package ? { package: values.package } : {}) });
      print(comparisonToMarkdown(c), c);
      return c.verdict === 'not-compatible' ? 1 : 0;
    }
    case 'stock': {
      need(1, 'stock <MPN | LCSC code>');
      const a = await availability(args[0]!);
      print(availabilityToMarkdown(a), a);
      return a.stock > 0 ? 0 : 1;
    }
    case 'swap': {
      need(1, 'swap <MPN | LCSC code> [--max 5]');
      const r = await swap(args[0]!, { ...opts, max: Number(values.max) || 5 });
      print(swapToMarkdown(r), r);
      return r.candidates.some((c) => c.verdict === 'drop-in' && (c.stock ?? 0) > 0) ? 0 : 1;
    }
    case 'bom': {
      need(1, 'bom <file.csv|tsv> [--boards N]');
      const r = await checkBom(await readFile(args[0]!, 'utf8'), { file: path.basename(args[0]!), boards: Number(values.boards) || 1 });
      print(bomToMarkdown(r), r);
      return r.problems ? 1 : 0;
    }
    case 'text': {
      need(1, 'text <part> [--pages 3,4]');
      const prep = await fetchDatasheet(args[0]!, opts);
      const idx = values.pages ? values.pages.split(',').map((n) => Number(n) - 1).filter((i) => i >= 0 && i < prep.text.pages.length) : selectPages(prep.text, 8, 120_000);
      console.log(renderPages(prep.text, idx));
      console.error(`\n${prep.text.pages.length} pages; pdf: ${prep.source.pdfPath}`);
      return 0;
    }
    case 'mcp': {
      const { serveStdio } = await import('./mcp.js');
      await serveStdio(opts);
      return -1; // keep running
    }
    case 'cache':
      console.log(values.cache ?? cacheRoot());
      return 0;
    default:
      console.error(`unknown command "${cmd}"\n\n${HELP}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => { if (code >= 0) process.exitCode = code; },
  (e: unknown) => { console.error(`chipsnitch: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 1; },
);
