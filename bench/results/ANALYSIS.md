# Benchmark: 49 parts, hand-checked (2026-12-15)

The answer key is KiCad's official symbol library. The extractor was Claude Opus through the Claude Code CLI (`--provider claude-code`). Raw output is in the `claude-code_default-*.md` file next to this one; re-run it with `npx tsx bench/run.ts`.

The parts are regulators, USB-UART bridges, RS-232/485 and CAN transceivers, MCUs (ATmega, ATtiny, STM32, RP2040), sensors, flash and EEPROM, logic, op-amps, a DAC, discrete transistors, motor and LED drivers, and an RTC.

## Results

**45 of 49 parts ran, covering 638 pins.**

| | |
|---|---|
| Pins found | **635 / 638 (99.5%)** |
| Pin roles match KiCad | **632 / 638 (99.1%)** |
| Pin names match KiCad (strict) | 601 / 638 (94.2%) |
| Pin names match, counting vendor naming schemes as matches (hand-checked, see below) | 630 / 638 (98.7%) |
| Quotes re-found in the datasheets | 2392 / 2397 (99.8%) |

**Wrong pin numbers found by hand-checking every mismatch: 0.**

**Not run (4):**
- three datasheets LCSC serves as scans with no text layer (AP2112K, FT232RL, USBLC6-2SC6), since chipsnitch has no OCR yet;
- one KiCad symbol (MAX485E) that couldn't be downloaded because gitlab.com rate-limited us mid-run.

## Every mismatch, checked against the datasheet

### Real disagreements between the datasheet and KiCad: chipsnitch is right

| Part | Pin | Datasheet (chipsnitch) | KiCad | Notes |
|---|---|---|---|---|
| **CH340C** | 8 | OUT# (modem output; TNOW/DTR# on newer lots) | NC | The SOP16 column of WCH's pin table puts OUT# on pin 8, and page 2 describes using pin 8. |
| LIS3DH | 10 | RES, "connect to GND" | GND | The same instruction under a different name. |

### Datasheet numbering that differs from the standard footprint

- **XC6206P332MR** (UMW, LCSC C347376), pins 2 and 3. chipsnitch read **2 = Input, 3 = Output** from UMW's page 1 drawing; KiCad has 2 = VO, 3 = VI. The positions in the drawing show what is going on: UMW labels the **top** lead "2" (Input) and the bottom-right lead "3" (Output), while every standard SOT-23 footprint numbers the top pad 3 and the bottom-right pad 2. So the leads are physically where KiCad expects them, and a board built from KiCad's symbol and footprint works. The numbering is the trap: a symbol made from UMW's pin numbers, on a standard footprint, would put the regulator in backwards. An earlier version of this analysis called it a real input/output swap; that was wrong. chipsnitch flagged these pins `pin-number-unproven` because they came from a drawing, and it can't yet tell a renumbered drawing from a real swap.

### Vendor naming schemes: same pins, different names (counted as misses in the strict score)

- **74HC595D** (13 pins): LCSC's part is Nexperia, whose datasheet uses Q0–Q7, Q7S, MR, SHCP, STCP and DS. KiCad uses TI's names: QA–QH, QH', SRCLR, SRCLK, RCLK, SER. Every pin number maps to the same function.
- **ULN2003A** (16 pins): TI's datasheet names pins 1B–7B, 1C–7C and E; KiCad uses I1–I7, O1–O7 and GND. They're the same pins.

### Other naming and convention differences

- **MAX3232 pin 2:** "V+" vs "VS+". This is the same charge-pump output.
- **MCP2551 pin 5:** VREF classed as signal, while KiCad types it power_out. It's a reference output, so either reading is defensible.
- **ATmega32U4 pin 6:** UCAP classed as power, while KiCad types it passive. It's a regulator capacitor pin.
- **RP2040 pin 56:** QSPI_CSn vs `~{QSPI_SS}`. These are the same pin, under different names in the datasheet and the symbol.

### Failures

- **L7805CV:** no pins extracted, because ST's datasheet shows the TO-220 pinout only as a drawing. Verification reported it with an `error no-pins` finding and confidence 0, and nothing wrong reached the output.

## What the confidence score caught

Median confidence was 0.97. The lowest records were low for real reasons:

- **CP2102N:** the QFN28 pinout, which is the one the benchmark scores, is perfect (29/29). The extraction left out pins of the QFN24 and QFN20 variants, which the record also lists, and each missing pin is an error.
- **NE555, XC6206, AMS1117 (8-pin variant), W25Q32 (BGA "Multiple NC" rows):** these pins came from drawings or summary rows. They're flagged `pin-number-unproven`, so a human knows to look at the figure.

## Grading rules (`bench/run.ts`)

Names match when they are equal, when one abbreviates the other (RST/RESET), when they're supply aliases (GND/V-/VSS, VCC/V+/VDD), when one is a unit pin of the other (1IN+ vs +), or when they differ only in active-low notation (nSLEEP vs `~{SLEEP}`). The exposed pad is paired with KiCad's pad number.

Some KiCad typing conventions are accepted as matches:
- outputs typed `power_out` (switch nodes, motor outputs) on pins that aren't supplies;
- supply pins typed `passive`;
- `V-` as ground on single-supply op-amps.

Everything else counts as a miss.
