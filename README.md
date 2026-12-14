# chipsnitch

**It snitches on wrong pins.** Give it a part number. chipsnitch finds the datasheet, extracts the pinout and ratings with an LLM, and then checks every fact. Each pin and limit carries a page number and a verbatim quote, and chipsnitch re-finds that quote in the PDF without a model. Facts it can't prove are flagged.

It's built for AI tools that design circuit boards, and for the people checking their work. You can use it as a library, a CLI, or an MCP server.

```
$ chipsnitch compare TCA9406DCUR SN74AVC2T45DCUR

## SN74AVC2T45 as a replacement for TCA9406DCUR: not-compatible
US8 (DCU) vs VSSOP-8 (DCU)

- ✗ pin-role: pin 1: SDA_B (signal) vs VCCA (power)
- ✗ pin-role: pin 2: GND (gnd) vs A1 (signal)
- ✗ pin-role: pin 3: VCCA (power) vs A2 (signal)
- ✗ pin-role: pin 4: SDA_A (signal) vs GND (gnd)
- ! pin-name: pin 5: SCL_A vs DIR: same role, check the function
- ! pin-name: pin 6: OE vs B2: same role, check the function
- ✗ pin-role: pin 7: VCCB (power) vs B1 (signal)
- ✗ pin-role: pin 8: SCL_B (signal) vs VCCB (power)
```

Same package, same footprint, and a completely different pinout. Swapping one for the other powers a signal line. This exact substitution [showed up in a real open-hardware BOM](https://github.com/open-ephys/acquisition-board/issues/16).

## Why

LLMs are good at circuits and bad at pinouts. A part's real pin map and limits live in a PDF datasheet, so a model either guesses or copies a symbol someone drew years ago. A wrong pin means a dead board.

The existing fixes are static. KiCad libraries and distributor databases only cover parts someone already entered, and they can't answer a question about one specific part. chipsnitch works on demand:

- **Any part, on demand.** Give it an MPN, an LCSC code, a URL or a PDF. It resolves, downloads, extracts and caches, with no database to maintain.
- **Every fact is proven.** Each pin and rating cites `page + verbatim quote`, and chipsnitch re-finds the quote in the PDF text. It also checks the pin set against the package (8 pins, plus the exposed pad, for an SOIC-8 with a thermal pad) and, if you ask, against a KiCad symbol. You get a confidence score and a list of findings. Verification never calls a model, so anyone can re-run it.
- **Ask it anything.** For example: *what's the max voltage on ENA, and what happens if it floats?* It answers only from the datasheet and quotes it.

```
$ chipsnitch ask TPS5430 "max voltage on ENA, and what if it floats?"

ENA (pin 5) has an absolute maximum of 7 V. Floating ENA enables the device:
an internal pull-up current source turns it on once VIN passes UVLO.

- p.4 ✓  "ENA   –0.3   7"
- p.3 ✓  "On/off control. Below 0.5 V, the device stops switching. Float the pin to enable."
- p.10 ✓ "The ENA pin has an internal pull-up current source, allowing the user to float the ENA pin."
```

## Benchmark

The answer key is KiCad's official symbol library: thousands of parts whose pin numbers and names were checked by humans. Ten parts, from a 3-pin LDO to a 48-pin STM32, 136 pins in all:

| | |
|---|---|
| Pins found | **100%** |
| Pin names match KiCad | **98.5%** |
| Pin roles match KiCad | **99.3%** |
| Quotes re-found in the datasheet | **557 / 557** |

Both remaining misses are real disagreements, not extraction errors. CH340C pin 8 is `OUT#` in the current WCH datasheet but NC in the KiCad symbol. LIS3DH pin 10 is "RES, connect to GND" in the datasheet but `GND` in KiCad. See [bench/results](bench/results/) for every mismatch, checked by hand, and the grading rules. Re-run it with `npx tsx bench/run.ts`.

## Use it

Install from GitHub; npm publishing is coming:
```
npm i -g github:SIDDHANTCOOKIE/chipsnitch
```

**CLI**
```
chipsnitch get <part> [--format md|json|copperhead] [--package SOIC-8]
chipsnitch ask <part> "question"
chipsnitch check-symbol <part> Library:Symbol     # or path/to/lib.kicad_sym:Symbol
chipsnitch compare <partA> <partB>                # drop-in | pin-compatible | not-compatible
chipsnitch text <part> --pages 3,4                # datasheet text with page markers, no model
```
`<part>` can be an MPN (`TPS5430DDAR`), an LCSC code (`C9864`), a datasheet URL, or a PDF path. Exit codes make it a CI gate: `check-symbol` and `compare` exit 1 on a mismatch, and `get --min-confidence 0.9` exits 2 below that confidence.

**MCP server** (Claude Code, Cursor, Claude Desktop, any MCP host)
```
claude mcp add chipsnitch -- chipsnitch mcp
```
It exposes five tools: `get_part`, `ask_datasheet`, `check_symbol`, `compare_parts`, and `datasheet_text`. `datasheet_text` needs no model; the host's own model reads the pages.

**Library**
```ts
import { getPart, checkSymbol, compare, ask } from 'chipsnitch';

const part = await getPart('TPS5430DDAR');   // pins, ratings, citations, confidence
const sym = await checkSymbol('C9864', 'Regulator_Switching:TPS5430DDA');
if (!sym.ok) console.log(sym.findings);      // "pin 4: datasheet says VSENSE, symbol says ENA"
```

### Model access

| `--provider` | Uses | Setup |
|---|---|---|
| `claude-code` | Your logged-in Claude Code CLI. No API key needed | `claude auth login` |
| `anthropic` | The Claude API. Small PDFs go in as documents alongside the text | `ant auth login`, or set `ANTHROPIC_API_KEY` |

By default chipsnitch uses an API credential if one exists, and the `claude` CLI otherwise. The default models are `claude-opus-5-5` and `opus`; override with `--model` or `CHIPSNITCH_MODEL`. The provider is a small interface, so other models can plug in.

## How it works

1. **Resolve.** MPN → LCSC code (JLCSearch), then LCSC code → datasheet URL (LCSC). Both are public and keyless. Pass a URL or a PDF to skip this step.
2. **Fetch.** Download the PDF. chipsnitch checks it really is a PDF, enforces a size limit, and records its sha256.
3. **Text.** pdf.js text runs are regrouped into rows, so each row of a pin table stays on one line. The text is saved as `datasheet.pdf.txt` with page markers.
4. **Extract.** One structured LLM call over the first pages plus any pin or ratings table pages.
5. **Verify.** Deterministic checks, no model:
   - citation re-find (exact, then tolerant of whitespace and unicode);
   - pin set vs package;
   - the supplier's package vs the datasheet;
   - range sanity;
   - optionally, the KiCad symbol.
6. **Cache.** One folder per part, keyed by the PDF's hash, so a new datasheet revision gets re-extracted.

### For AI-EDA tools

`--format copperhead` writes the `pinout` record proposed for [copperhead](https://github.com/copperheadhq/copperhead/pull/589): pads with roles and names, and a source quote. `--out docs/datasheets/` copies in the PDF and the `.pdf.txt` file that the record's quote is matched against. Other formats are small adapters in `src/export/`. PRs are welcome.

## Limits

- Part lookup goes through LCSC's catalog. Parts LCSC doesn't sell need a URL or a PDF.
- Scanned datasheets with no text layer are rejected; there is no OCR yet.
- Extraction is an LLM call. Verification catches bad quotes and wrong pin counts, but not a model that misreads a row and quotes it correctly. That's what `check-symbol` and the confidence score are for.
- There's no parametric search or stock/price data yet.

## Development

```
npm install
npm test                          # offline unit tests + smoke tests of the CLI and MCP server
npx tsx scripts/offline-e2e.ts    # real datasheet and KiCad symbol, hand-written extraction, no model
```

License: Apache-2.0
