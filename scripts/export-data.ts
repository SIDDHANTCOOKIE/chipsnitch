/**
 * Copy verified part records from the local cache into data/parts/, the dataset
 * that ships with the package. Local file paths are removed. A record is reused
 * by anyone whose downloaded datasheet has the same sha256, so it skips the
 * model call; verification still re-runs against their own copy of the PDF.
 *
 *   npx tsx scripts/export-data.ts [--min-confidence 0.8]
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { cacheRoot } from '../src/cache.js';

const { values } = parseArgs({ options: { 'min-confidence': { type: 'string', default: '0.8' } } });
const min = Number(values['min-confidence']);
const root = path.join(cacheRoot(), 'parts');
await mkdir('data/parts', { recursive: true });
let kept = 0, skipped = 0;
for (const key of (await readdir(root)).sort()) {
  const file = path.join(root, key, 'record.json');
  if (!existsSync(file)) continue;
  const rec = JSON.parse(await readFile(file, 'utf8'));
  if (!/part@1$/.test(rec.schema ?? '') || (rec.verification?.confidence ?? 0) < min) { skipped++; continue; }
  const { pdfPath: _p, textPath: _t, input: _i, ...source } = rec.source;
  await writeFile(path.join('data/parts', `${key}.json`), JSON.stringify({ ...rec, schema: 'chipsnitch/part@1', source }, null, 2) + '\n');
  kept++;
}
console.log(`exported ${kept} records to data/parts (skipped ${skipped} below ${min} confidence)`);
