<p align="center"><img src="assets/banner.svg" alt="chipsnitch: it snitches on wrong pins" width="100%"></p>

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
- **Can you buy it?** `chipsnitch stock` gives live stock, price breaks, lifecycle, JLCPCB basic or extended class, and LCSC's alternates. The alternates come unchecked, so pipe them into `compare` before trusting any of them.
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

The answer key is KiCad's official symbol library, which humans maintain and review. The test set is 49 everyday parts: regulators, USB-UART bridges, CAN and RS-485 transceivers, MCUs (ATmega, STM32, RP2040), sensors, flash memory, logic, op-amps, and motor and LED drivers. 45 of them ran, covering 638 pins.

| | |
|---|---|
| Pins found | **99.5%** |
| Pin roles match KiCad | **99.1%** |
| Pin names match KiCad | **98.7%** (94.2% strict; the gap is vendor naming like Nexperia's Q0–Q7 vs TI's QA–QH) |
| Quotes re-found in the datasheet | **2392 / 2397** |
| Wrong pin numbers, after hand-checking every mismatch | **0** |

The interesting results are where KiCad and the datasheet disagree:

- **The XC6206P332MR that LCSC sells (UMW-made, C347376) has input and output swapped** compared with the Torex original that KiCad's symbol follows. Lay out the board with the KiCad symbol, assemble it with LCSC's part, and the regulator goes in backwards. chipsnitch reads the pinout from the datasheet you'll actually buy against. It also flagged those pins `pin-number-unproven`, because the pinout comes from a drawing, not a table.
- **CH340C pin 8** is a modem output (`OUT#`) in WCH's current pin table; KiCad marks it NC.
- **L7805** shows its pinout only as a drawing, and no pins came out. Verification reported that as an error with confidence 0, rather than returning something wrong.

Of the 4 parts that didn't run, 3 are datasheets LCSC serves as scans (there's no OCR yet). Every mismatch, the grading rules and the raw output are in [bench/results](bench/results/ANALYSIS.md). Re-run it with `npx tsx bench/run.ts`.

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
chipsnitch stock <part>                           # stock, price breaks, lifecycle, alternates (no model)
chipsnitch text <part> --pages 3,4                # datasheet text with page markers, no model
```
`<part>` can be an MPN (`TPS5430DDAR`), an LCSC code (`C9864`), a datasheet URL, or a PDF path. Exit codes make it a CI gate: `check-symbol` and `compare` exit 1 on a mismatch, and `get --min-confidence 0.9` exits 2 below that confidence.

**MCP server** (Claude Code, Cursor, Claude Desktop, any MCP host)
```
claude mcp add chipsnitch -- chipsnitch mcp
```
It exposes six tools: `get_part`, `ask_datasheet`, `check_symbol`, `compare_parts`, `part_availability`, and `datasheet_text`. The last two need no model.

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
- Extraction is an LLM call. Verification catches bad quotes, wrong pin counts, and pins whose number the quote doesn't prove (pinouts read off drawings). It can't catch a model that misreads a pin-table row and still quotes it correctly; `check-symbol` is the cross-check for that.
- Stock and prices come from LCSC only, and there's no parametric search across parts yet.

## Development

```
npm install
npm test                          # offline unit tests + smoke tests of the CLI and MCP server
npx tsx scripts/offline-e2e.ts    # real datasheet and KiCad symbol, hand-written extraction, no model
```

License: Apache-2.0
