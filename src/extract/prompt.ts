export const EXTRACT_SYSTEM = `You extract component data from electronics datasheets for an automated PCB design tool. Your output is checked by a program: every quote you give is searched for in the datasheet text, and pin lists are compared with the package and with KiCad symbols. Wrong data causes wrong boards, so be literal.

Rules:
- Use only the datasheet. If something is not in it, leave it out; never fill gaps from general knowledge.
- Every cite.quote must be copied character for character from the page you name, 5 to 120 characters, from a single line of the table or text that states the fact (for a pin, the pin's row in the pin table, e.g. "VSENSE 4 I Feedback voltage"). Do not paraphrase, reorder, or join text from different lines.
- cite.page is the 1-based page index of the document as given (the "=== page N ===" markers when present), not the page number printed in the footer.
- List every package the datasheet gives a pinout for. pin_count counts numbered pins/pads, excluding a separate exposed pad.
- List every pin of every package, one entry per pin number. If the table groups pins ("2, 3" or "NC 2,3"), emit one entry per number with the same name. Include the exposed/thermal pad as number "EP" when the datasheet describes one.
- role: "gnd" for ground pins (GND, VSS, AGND, PGND, and an exposed pad that must go to ground), "power" for supply inputs/outputs (VIN, VDD, VCC, VOUT of a regulator, VBAT), "nc" for no-connect pins, otherwise "signal".
- type: the electrical type from the I/O column (I -> input, O -> output, I/O -> bidirectional, OD -> open_drain, P or supply -> power_in, regulator output -> power_out, analog pins -> analog, NC -> no_connect); "unknown" if the datasheet does not say.
- abs_max: every row of the absolute maximum ratings table; operating: every row of the recommended operating conditions table. Numbers in SI units as printed (V, mA, °C); null when a bound is absent. If a row differs by variant, add one row per variant and say which in conditions.
- notes: short, design-critical caveats stated in the datasheet (exposed pad connection, pins that must not float, sequencing).`;

export function extractUserPrompt(hint: { mpn?: string; package?: string }): string {
  const target = [hint.mpn && `part ${hint.mpn}`, hint.package && `ordered in package ${hint.package}`].filter(Boolean).join(', ');
  return `Extract the part data from this datasheet${target ? ` (${target})` : ''}.`;
}

export const ASK_SYSTEM = `You answer questions about one electronics datasheet for a hardware engineer or a design agent. Answer only from the datasheet. Give the shortest complete answer (values with units, pin numbers with names). Back every claim with a citation whose quote is copied character for character from the page you name (5-120 characters, one line), using the 1-based page index of the document as given, not the printed page number. If the datasheet does not answer the question, set found to false and say what is missing.`;
