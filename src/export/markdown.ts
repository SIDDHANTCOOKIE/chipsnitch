import type { Availability } from '../sourcing.js';
import type { AnswerRecord, Finding, PartRecord, Rating } from '../schema.js';
import type { Comparison, SymbolCheck } from '../pipeline.js';

const cell = (s: string | number | null) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const icon = (f: Finding) => (f.severity === 'error' ? '✗' : f.severity === 'warning' ? '!' : 'i');

function findings(list: Finding[]): string {
  if (!list.length) return '_No findings._\n';
  return list.map((f) => `- ${icon(f)} **${f.code}**: ${f.message}`).join('\n') + '\n';
}

function ratings(title: string, rows: Rating[]): string {
  if (!rows.length) return '';
  const body = rows.map((r) => `| ${cell(r.parameter)} | ${cell(r.pins)} | ${cell(r.min)} | ${cell(r.max)} | ${cell(r.unit)} | ${cell(r.conditions)} | p.${r.cite.page} |`).join('\n');
  return `\n### ${title}\n\n| Parameter | Pins | Min | Max | Unit | Conditions | Source |\n|---|---|---|---|---|---|---|\n${body}\n`;
}

export function partToMarkdown(rec: PartRecord): string {
  const status = new Map(rec.verification.citations.checks.map((c) => [c.at, c.status]));
  const v = rec.verification;
  let out = `# ${rec.mpn} (${rec.manufacturer})\n\n${rec.description}\n\n`;
  out += `Confidence **${Math.round(v.confidence * 100)}%**: ${v.citations.verified}/${v.citations.total} citations re-found in the datasheet. Source: ${rec.source.url ?? rec.source.input} (${rec.source.pages} pages, sha256 ${rec.source.sha256.slice(0, 12)}). Extracted by ${rec.extractedBy.provider}/${rec.extractedBy.model}.\n`;
  for (const pkg of rec.packages) {
    const pins = rec.pins.map((p, i) => ({ p, i })).filter(({ p }) => p.package === pkg.name);
    out += `\n## ${pkg.name}: ${pkg.pin_count} pins${pkg.exposed_pad ? ' + exposed pad' : ''}\n\n| # | Name | Role | Type | Function | Source |\n|---|---|---|---|---|---|\n`;
    out += pins.map(({ p, i }) => {
      const s = status.get(`pins[${i}]`);
      const mark = s === 'exact' || s === 'fuzzy' ? '✓' : s === 'wrong_page' ? '~' : '?';
      return `| ${cell(p.number)} | ${cell(p.name)} | ${p.role} | ${p.type} | ${cell(p.function)} | p.${p.cite.page} ${mark} |`;
    }).join('\n') + '\n';
  }
  out += ratings('Absolute maximum ratings', rec.abs_max);
  out += ratings('Recommended operating conditions', rec.operating);
  if (rec.notes.length) out += `\n### Notes\n\n${rec.notes.map((n) => `- ${n}`).join('\n')}\n`;
  out += `\n### Verification findings\n\n${findings(v.findings)}`;
  return out;
}

export function answerToMarkdown(a: AnswerRecord): string {
  const cites = a.citations.map((c, i) => `- p.${c.page} ${a.citationChecks[i]?.status === 'not_found' ? '(quote not re-found)' : '✓'}: "${c.quote}"`).join('\n');
  return `**Q:** ${a.question}\n\n${a.found ? '' : '_Not answered by the datasheet._ '}${a.answer}\n\n${cites}\n`;
}

export function symbolCheckToMarkdown(s: SymbolCheck): string {
  return `## ${s.ok ? '✓' : '✗'} ${s.symbol.name} vs ${s.part} (${s.package ?? 'no package'})\n\nSymbol pins: ${s.symbol.pins}${s.symbol.footprint ? `, footprint ${s.symbol.footprint}` : ''}\n\n${findings(s.findings)}`;
}

export function comparisonToMarkdown(c: Comparison): string {
  return `## ${c.b.part} as a replacement for ${c.a.part}: **${c.verdict}**\n\n${c.a.package} vs ${c.b.package}\n\n${findings(c.findings)}`;
}

export function availabilityToMarkdown(a: Availability): string {
  const lines = [`## ${a.mpn}${a.manufacturer ? ` (${a.manufacturer})` : ''}: ${a.stock.toLocaleString('en-US')} in stock`, ''];
  lines.push(`LCSC ${a.lcsc} · ${a.package ?? 'package unknown'} · lifecycle ${a.lifecycle} · JLCPCB ${a.jlcAssembly} part · ${a.url}`);
  lines.push(`Retrieved ${a.retrievedAt}.`, '');
  for (const w of a.warnings) lines.push(`- ⚠ ${w}`);
  if (a.warnings.length) lines.push('');
  if (a.prices.length) {
    lines.push('| Qty | USD each |', '|---|---|', ...a.prices.map((p) => `| ${p.qty}+ | ${p.usd} |`), '');
  }
  const params = Object.entries(a.parameters);
  if (params.length) lines.push('**Parameters:** ' + params.map(([k, v]) => `${k} ${v}`).join(' · '), '');
  if (a.alternates.length) {
    lines.push('**Alternates listed by LCSC** (not checked; run `chipsnitch compare`): ' + a.alternates.map((x) => `${x.mpn} (${x.lcsc})`).join(', '));
  }
  return lines.join('\n');
}
