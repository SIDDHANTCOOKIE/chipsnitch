import os from 'node:os';
import path from 'node:path';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';

/** Cache root: $CHIPSNITCH_CACHE, else the platform cache dir. One folder per part. */
export function cacheRoot(): string {
  if (process.env.CHIPSNITCH_CACHE) return path.resolve(process.env.CHIPSNITCH_CACHE);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'chipsnitch', 'cache');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'chipsnitch');
  return path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'chipsnitch');
}

export interface PartPaths {
  dir: string;
  pdf: string;
  text: string;
  record: string;
}

export function partPaths(key: string, root = cacheRoot()): PartPaths {
  const dir = path.join(root, 'parts', key);
  return { dir, pdf: path.join(dir, 'datasheet.pdf'), text: path.join(dir, 'datasheet.pdf.txt'), record: path.join(dir, 'record.json') };
}

export async function readJson<T>(file: string): Promise<T | null> {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function writeAtomic(file: string, data: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}
