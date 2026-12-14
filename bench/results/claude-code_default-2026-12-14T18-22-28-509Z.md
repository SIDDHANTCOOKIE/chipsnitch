# chipsnitch pinout benchmark: claude-code/default

Answer key: KiCad official symbol library. 10/10 parts ran.

Pins found 100.0%, names correct 98.5%, roles correct 99.3%.

| Part | Symbol | Pins | Found | Names | Roles | Citations | Confidence |
|---|---|---|---|---|---|---|---|
| C9864 | Regulator_Switching:TPS5430DDA | 9 | 9 | 9 | 9 | 25/25 | 1 |
| TPS54302DDCR | Regulator_Switching:TPS54302 | 6 | 6 | 6 | 6 | 21/21 | 0.97 |
| AMS1117-3.3 | Regulator_Linear:AMS1117-3.3 | 3 | 3 | 3 | 3 | 26/26 | 0.94 |
| CH340C | Interface_USB:CH340C | 16 | 16 | 15 | 15 | 68/68 | 1 |
| ATTINY84A-SSU | MCU_Microchip_ATtiny:ATtiny84A-SS | 14 | 14 | 14 | 14 | 57/57 | 1 |
| STM32F103C8T6 | MCU_ST_STM32F1:STM32F103C8Tx | 48 | 48 | 48 | 48 | 118/118 | 1 |
| LIS3DHTR | Sensor_Motion:LIS3DH | 16 | 16 | 15 | 16 | 29/29 | 1 |
| TXS0102DCUR | Logic_LevelTranslator:TXS0102DCU | 8 | 8 | 8 | 8 | 75/75 | 1 |
| NE555DR | Timer:NE555D | 8 | 8 | 8 | 8 | 87/87 | 1 |
| LM358DR | Amplifier_Operational:LM358 | 8 | 8 | 8 | 8 | 51/51 | 1 |

## Mismatches (check each against the datasheet)

- CH340C pin 8: chipsnitch OUT#/signal, KiCad NC/no_connect
- LIS3DHTR pin 10: chipsnitch RES/gnd, KiCad GND/passive

Grading: names match allowing abbreviations (RST/RESET), supply aliases (GND/V-/VSS, VCC/V+/VDD) and unit pins (1IN+ vs +); the exposed pad is paired with KiCad's pad number; KiCad's power_out switch nodes and V- grounds are accepted. Everything else counts as a miss.
