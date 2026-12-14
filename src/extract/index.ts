import { spawnSync } from 'node:child_process';
import { AnthropicProvider } from './anthropic.js';
import { ClaudeCodeProvider } from './claude-code.js';
import type { Provider } from './types.js';

export type { Provider, DatasheetInput } from './types.js';
export { ProviderError } from './types.js';
export { AnthropicProvider, ClaudeCodeProvider };

export type ProviderName = 'anthropic' | 'claude-code';

function hasClaudeCli(): boolean {
  const r = spawnSync(process.env.CHIPSNITCH_CLAUDE_BIN ?? 'claude', ['--version'], { stdio: 'ignore', windowsHide: true });
  return r.status === 0;
}

/**
 * Pick a provider: an explicit name wins; otherwise the API when credentials are
 * in the environment, else a logged-in Claude Code CLI.
 */
export function makeProvider(name?: ProviderName | string, model?: string): Provider {
  const pick = name ?? process.env.CHIPSNITCH_PROVIDER ??
    (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE ? 'anthropic' : hasClaudeCli() ? 'claude-code' : 'anthropic');
  if (pick === 'anthropic') return new AnthropicProvider(model ?? process.env.CHIPSNITCH_MODEL ?? 'claude-opus-5-5');
  if (pick === 'claude-code') return new ClaudeCodeProvider(model ?? process.env.CHIPSNITCH_MODEL ?? 'opus');
  throw new Error(`unknown provider "${pick}" (use anthropic or claude-code)`);
}
