# Are supplier "alternates" safe swaps, and can a model tell?

**Question.** When a part is out of stock, the supplier offers alternates. How many of them really fit the same footprint? And can a frontier model tell the real drop-ins from the look-alikes, without the datasheets and with them?

**Short answer.**
- 21 of 51 LCSC-listed alternates (41%) are not drop-ins. 11 (22%) have a pin doing a different job, such as power where the original has a signal.
- A model answering from part numbers alone catches 9 of those 11, but passes one unsafe part.
- Given both datasheets, the model catches all 11 with no false alarms. It also never calls anything a drop-in, so every answer still needs a human.
- chipsnitch's deterministic comparison commits to a verdict. The model's disagreements found four bugs in that comparison.

## Data

- **Anchors:** 47 parts from the [pin benchmark](../results/ANALYSIS.md) that LCSC sells, minus two with scanned datasheets.
- **Candidates:** LCSC's `alternatePartList` for each anchor, up to 3, preferring other brands over the same part in another packaging. That gave 99 pairs ([candidates.json](candidates.json)).
- **Labelled:** 56 pairs so far, cross-brand first. 51 could be compared; for 5, a datasheet had no pins for the package, or the download timed out.

| Label | Pairs | Meaning |
|---|---|---|
| drop-in | 30 | Same package size, every pin the same job, B's absolute maximum ratings at least as wide |
| pin-compatible | 10 | Same power, ground and package, but a signal pin's job or a rating differs: check before swapping |
| not-compatible | 11 | A pin's role differs (power vs signal, ground vs data) or the pin count differs |

44 of the 51 are cross-brand. Every not-compatible pair is cross-brand.

## How labels were made

1. chipsnitch extracts each datasheet's pinout and ratings. Every pin cites a page and a quote that is re-found in the PDF.
2. `compare()` checks pin roles, names and ratings pin by pin. No model is involved.
3. **Hand-check.** I re-read every pair where a model disagreed with the label. That found four bugs in `compare()`, all fixed (and tested) before the final labels:
   - **GND vs VEE on an op-amp's pin 4** was called not-compatible. It is the same pin in single-supply use: LM358 clones were wrongly rejected.
   - **A record with no pins for the package** compared as drop-in against another empty one. It now refuses to compare.
   - **Signal pins with different jobs** (CP2104's RTS/CTS vs CP2110's GPIOs) were only a warning, so the verdict stayed drop-in. They now block drop-in.
   - **`D+` vs `D-` matched as the same name**, because signs were stripped. This also affected `check-symbol`.

   The fix for the third bug needed better name matching so it wouldn't over-flag: `1OUT` = `Out1` = `Output A`, `T2OUT` = `TOUT2`, `FB` = `VSENSE`, `PH` = `SW`.

The labels are chipsnitch's after this review, not an independent ground truth. The numbers below measure agreement with a checked labeller, and the review was prompted only where a model disagreed.

## Results

Each model call asks: *is B a drop-in replacement for A on the same footprint? Answer drop-in, pin-compatible or not-compatible.*
- **Closed book:** part numbers only.
- **Open book:** plus the pin-table pages of both datasheets (up to 3 pages each, the ones the records cite).
- **Model:** Claude Opus 5.5, through the Claude Code CLI.

Grading never calls a model: `npx tsx bench/substitution/eval.ts --score`.

| Who answers | n | exact | not-compatible caught | unsafe "drop-in" | drop-ins called not-compatible |
|---|---|---|---|---|---|
| supplier list (always drop-in) | 51 | 30 (59%) | 0/11 | 21/21 | 0/30 |
| opus, closed book | 51 | 29 (57%) | 9/11 | 1/21 | 1/30 |
| opus, open book | 51 | 19 (37%) | 11/11 | 0/21 | 0/30 |

**Supplier lists are not compatibility claims.** Four in ten alternates need a check. One in five would put a supply or ground on a signal pin. Examples:
- MAX485 → MAX490: full duplex, VCC on pin 1.
- TXS0102 → LSF0102: GND on pin 1.
- MCP2562 → NCV7342: an output where the board feeds VIO.

**Closed book, the model knows a lot.** It recalls the MAX490 is full-duplex and that the CH343G uses pins 7/8 for something else. Its two misses both trust a marketing claim:
- CH9102X "with the CP2102N pinout": the datasheet puts a power pin, V3, on pin 22, where the CP2102N has GPIO.4.
- TJA1044T: pin 5 is n.c. where the MCP2562 has VIO.

Its one unsafe pass is a narrower rating (AZ1117, lead temperature 260 vs 265 °C). It also refused one real drop-in it couldn't verify without the datasheet (LW5933N23C). That's the right instinct; this time it was wrong.

**Open book, the model is safe but won't commit.** With both pin tables it caught every incompatible pair and raised no false alarms. But it called all 30 real drop-ins "pin-compatible". It keeps hedging, so a pipeline still has to send every answer to a human. Exact accuracy falls to 37%, below closed book.

**Deterministic comparison commits; the model audits it.** `compare()` gives 30 drop-ins a definite verdict, with the pin-by-pin evidence. Where the model disagreed, the disagreement pointed at real bugs (above). The working pattern was the model as a reviewer of a deterministic checker, not as the checker.

## Limits

- **51 pairs, one model, one supplier (LCSC).** The other 43 candidate pairs are not labelled yet.
- **Labels come from chipsnitch plus a hand-check.** Pairs where the model agreed with a wrong label would not have been reviewed.
- **"Pin-compatible" mixes two kinds of difference:** trivial rating ones (5 °C of soldering temperature) and functional ones (RS slope control vs S silent mode on a CAN transceiver). The findings say which, but the summary label doesn't.
- **Open book saw only the cited pin pages.** It may do better with the full datasheets, at much higher cost.

## Reproduce

```
npx tsx bench/substitution/build.ts collect          # LCSC alternates (no model)
npx tsx bench/substitution/build.ts label --jobs 2   # extract + compare (one model call per new datasheet)
npx tsx bench/substitution/relabel.ts                # re-run compare from cache (no model)
npx tsx bench/substitution/eval.ts --mode closed     # or --mode open
npx tsx bench/substitution/eval.ts --score           # grade (no model)
```

Files: [pairs.json](pairs.json) (labels with findings), [eval-results.json](eval-results.json) (every model answer with its reason).
