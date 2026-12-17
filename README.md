<p align="center"><img src="assets/banner.svg" alt="chipsnitch: it snitches on wrong pins" width="100%"></p>

<p align="center"><a href="https://www.npmjs.com/package/chipsnitch"><img src="https://img.shields.io/npm/v/chipsnitch" alt="npm"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0"></a> <a href="https://github.com/sponsors/SIDDHANTCOOKIE"><img src="https://img.shields.io/badge/sponsor-%E2%9D%A4-ea4aaa?logo=githubsponsors" alt="Sponsor"></a></p>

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

Supplier suggestions need the same check. For the TCA9406, LCSC's listed alternatives include the TXS0102 and the PCA9306. chipsnitch says the TXS0102 is a drop-in, and the PCA9306 is not: its ground, reference-voltage and clock pins sit where the TCA9406 has data, ground and supply.

## Why

LLMs are good at circuits and bad at pinouts. A part's real pin map and limits live in a PDF datasheet, so a model either guesses or copies a symbol someone drew years ago. A wrong pin means a dead board.

The existing fixes are static. KiCad libraries and distributor databases only cover parts someone already entered, and they can't answer a question about one specific part. chipsnitch works on demand:

- **Any part, on demand.** Give it an MPN, an LCSC code, a URL or a PDF. It resolves, downloads, extracts and caches, with no database to maintain.
- **Every fact is proven.** Each pin and rating cites `page + verbatim quote`, and chipsnitch re-finds the quote in the PDF text. It also checks the pin set against the package (8 pins, plus the exposed pad, for an SOIC-8 with a thermal pad) and, if you ask, against a KiCad symbol. You get a confidence score and a list of findings. Verification never calls a model, so anyone can re-run it.
- **Can you buy it, and what if you can't?** `chipsnitch stock` gives live stock, price breaks, lifecycle and JLCPCB basic or extended class. `chipsnitch swap` takes LCSC's listed alternates and runs `compare` on each one, so you get the drop-ins first and the look-alikes marked. `chipsnitch bom` checks a whole BOM for stock and lifecycle, with no model call, so it can run on every pull request.
- **Does the footprint fit?** `chipsnitch check-footprint` compares a KiCad footprint's pads with the datasheet's pins: a missing pin, an extra pad or a missing exposed pad routes cleanly and passes DRC, and this catches it.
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

- **The XC6206P332MR that LCSC sells (UMW-made, C347376) numbers its pins differently from the standard SOT-23 footprint.** UMW's drawing calls the top lead (Input) pin 2 and the bottom-right lead (Output) pin 3. KiCad's symbol and every standard SOT-23 footprint call them 3 and 2. The leads are physically in the same places, so a board built with KiCad's symbol and footprint works. But a symbol made from UMW's pin numbers, placed on a standard footprint, puts the regulator in backwards. chipsnitch reported the mismatch and flagged those pins `pin-number-unproven`, because they came from a drawing rather than a pin table. It can't yet tell a renumbered drawing from a real swap, so a human should look at the figure.
- **CH340C pin 8** is a modem output (`OUT#`) in WCH's current pin table; KiCad marks it NC.
- **L7805** shows its pinout only as a drawing, and no pins came out. Verification reported that as an error with confidence 0, rather than returning something wrong.

Of the 4 parts that didn't run, 3 are datasheets LCSC serves as scans (there's no OCR yet). Every mismatch, the grading rules and the raw output are in [bench/results](bench/results/ANALYSIS.md). Re-run it with `npx tsx bench/run.ts`.

### Are supplier alternates safe swaps?

51 real LCSC-listed alternates for those parts, each compared pin by pin and hand-checked ([report](bench/substitution/REPORT.md)):

| Who answers | not-compatible caught | unsafe "drop-in" | real drop-ins confirmed |
|---|---|---|---|
| supplier list | 0/11 | 21/21 | 30/30 |
| frontier model, part numbers only | 9/11 | 1/21 | 12/30 |
| frontier model, with both pin tables | 11/11 | 0/21 | 0/30 |
| chipsnitch `compare` (the labels, after hand-check) | 11/11 | 0/21 | 30/30 |

41% of the listed alternates aren't drop-ins, and 22% put a supply or ground where the original has a signal. Given the datasheets, the model is safe but never commits; `compare` commits, shows the pin-by-pin evidence, and the model's disagreements found four bugs in it, now fixed. The last row is the labeller grading itself, so read it as "what you get", not as accuracy.

## Use it

```
npm i -g chipsnitch
```
Or run it without installing: `npx chipsnitch get TPS5430DDAR`.

**CLI**
```
chipsnitch get <part> [--format md|json|copperhead] [--package SOIC-8]
chipsnitch ask <part> "question"
chipsnitch check-symbol <part> Library:Symbol     # or path/to/lib.kicad_sym:Symbol
chipsnitch compare <partA> <partB>                # drop-in | pin-compatible | not-compatible
chipsnitch stock <part>                           # stock, price breaks, lifecycle, alternates (no model)
chipsnitch swap <part>                            # LCSC's alternates, each checked with compare, drop-ins first
chipsnitch bom bom.csv --boards 50                # stock + lifecycle for every BOM line (no model)
chipsnitch check-footprint <part> Library:Footprint   # or path/to/fp.kicad_mod
chipsnitch text <part> --pages 3,4                # datasheet text with page markers, no model
```
`<part>` can be an MPN (`TPS5430DDAR`), an LCSC code (`C9864`), a datasheet URL, or a PDF path. Exit codes make it a CI gate: `check-symbol`, `check-footprint` and `compare` exit 1 on a mismatch, `bom` exits 1 when a line is short or not in normal production, and `get --min-confidence 0.9` exits 2 below that confidence.

**GitHub Action** (BOM check on every pull request)
```yaml
- uses: SIDDHANTCOOKIE/chipsnitch@main
  with:
    bom: hardware/bom.csv
    boards: 50
```
It writes the table to the job summary and fails the job when a line is short or not in normal production.

**MCP server** (Claude Code, Cursor, Claude Desktop, any MCP host)
```
claude mcp add chipsnitch -- chipsnitch mcp
```
It exposes seven tools: `get_part`, `ask_datasheet`, `check_symbol`, `compare_parts`, `find_replacements`, `part_availability`, and `datasheet_text`. The last two need no model.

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
- Scanned datasheets are read with OCR (tesseract.js, one page at a time). OCR can misread, so those records carry an `ocr-text` warning: check pin numbers against the PDF.
- `check-footprint` compares pad numbers, not pad size, pitch or position.
- Extraction is an LLM call. Verification catches bad quotes, wrong pin counts, and pins whose number the quote doesn't prove (pinouts read off drawings). It can't catch a model that misreads a pin-table row and still quotes it correctly; `check-symbol` is the cross-check for that.
- Stock and prices come from LCSC only, and there's no parametric search across parts yet.

## Development

```
npm install
npm test                          # offline unit tests + smoke tests of the CLI and MCP server
npx tsx scripts/offline-e2e.ts    # real datasheet and KiCad symbol, hand-written extraction, no model
```

## Sponsor

chipsnitch is free and open source, built and maintained by one person. If it saved you a board respin, or you'd like to see OCR for scanned datasheets, footprint checks and KiCad symbol generation sooner, you can [sponsor it on GitHub](https://github.com/sponsors/SIDDHANTCOOKIE).

License: Apache-2.0
