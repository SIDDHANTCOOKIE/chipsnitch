import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as lib from '../src/index.js';
import { buildServer } from '../src/mcp.js';

describe('library door', () => {
  it('exports the four operations and the schemas', () => {
    for (const k of ['getPart', 'ask', 'checkSymbol', 'compare', 'fetchDatasheet', 'Extraction', 'toCopperheadPinout', 'availability'] as const) {
      expect(lib[k]).toBeDefined();
    }
  });
});

describe('CLI door', () => {
  it('prints help and exits 0', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', '--help'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('chipsnitch check-symbol');
  });
  it('exits 1 on an unknown command', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'nope'], { encoding: 'utf8' });
    expect(r.status).toBe(1);
  });
});

describe('MCP door', () => {
  it('lists the six tools', async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const server = buildServer();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(b);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['ask_datasheet', 'check_symbol', 'compare_parts', 'datasheet_text', 'find_replacements', 'get_part', 'part_availability']);
    await client.close();
  });
});
