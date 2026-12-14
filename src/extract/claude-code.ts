import { spawn } from 'node:child_process';
import { z } from 'zod';
import { ProviderError, type DatasheetInput, type Provider } from './types.js';

/**
 * Claude through a logged-in Claude Code CLI (`claude -p`), for people without an
 * API key. The datasheet goes in as text on stdin; tools are disabled and the
 * output is constrained with --json-schema, then validated again with Zod.
 */
export class ClaudeCodeProvider implements Provider {
  readonly name = 'claude-code';
  constructor(readonly model = 'opus', private bin = process.env.CHIPSNITCH_CLAUDE_BIN ?? 'claude', private timeoutMs = 15 * 60_000) {}

  async structured<T>(opts: { system: string; prompt: string; datasheet: DatasheetInput; schema: z.ZodType<T> }): Promise<T> {
    const jsonSchema = JSON.stringify(z.toJSONSchema(opts.schema, { target: 'draft-7' }));
    const args = [
      '-p', '--output-format', 'json', '--no-session-persistence', '--tools', '',
      '--model', this.model, '--system-prompt', opts.system, '--json-schema', jsonSchema,
    ];
    const input = `Datasheet text, extracted page by page (quote from this text and use these page numbers):\n\n${opts.datasheet.text}\n\n${opts.prompt}`;
    const out = await run(this.bin, args, input, this.timeoutMs);
    let msg: { is_error?: boolean; result?: string; structured_output?: unknown };
    try {
      msg = JSON.parse(out);
    } catch {
      throw new ProviderError(`claude CLI returned non-JSON output: ${out.slice(0, 200)}`);
    }
    if (msg.is_error) throw new ProviderError(`claude CLI: ${msg.result ?? 'unknown error'}`);
    let value: unknown = msg.structured_output;
    if (value === undefined && typeof msg.result === 'string') {
      const m = msg.result.match(/\{[\s\S]*\}/);
      try {
        value = m ? JSON.parse(m[0]) : undefined;
      } catch {
        value = undefined;
      }
    }
    const parsed = opts.schema.safeParse(value);
    if (!parsed.success) throw new ProviderError(`claude CLI output did not match the schema: ${parsed.error.message.slice(0, 300)}`);
    return parsed.data;
  }
}

function run(bin: string, args: string[], stdin: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    // No shell: arguments (system prompt, JSON schema) go to the process verbatim.
    const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new ProviderError(`claude CLI timed out after ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new ProviderError(`could not start "${bin}": ${e.message}. Install Claude Code or use --provider anthropic.`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (out.trim()) resolve(out);
      else reject(new ProviderError(`claude CLI exited ${code}: ${err.trim().slice(0, 300)}`));
    });
    child.stdin.end(stdin);
  });
}
