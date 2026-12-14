import { readFile, stat } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { ProviderError, type DatasheetInput, type Provider } from './types.js';

/** PDFs up to this size and page count go to the model as documents; larger ones as extracted text. */
const PDF_MAX_BYTES = 24 * 1024 * 1024;
const PDF_MAX_PAGES = 100;

/**
 * Claude through the Anthropic API. Small datasheets go in as PDF documents, so the
 * model sees table layout; the extracted text goes alongside so page markers and
 * quotes line up with what the verifier searches. Credentials resolve the SDK's
 * usual way (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile).
 */
export class AnthropicProvider implements Provider {
  readonly name = 'anthropic';
  private client: Anthropic;
  constructor(readonly model = 'claude-opus-5-5', client?: Anthropic) {
    this.client = client ?? new Anthropic();
  }

  private async content(d: DatasheetInput, prompt: string): Promise<Anthropic.Beta.Messages.BetaContentBlockParam[]> {
    const blocks: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
    if (d.pdfPath && d.pageCount <= PDF_MAX_PAGES && (await stat(d.pdfPath)).size <= PDF_MAX_BYTES) {
      const data = (await readFile(d.pdfPath)).toString('base64');
      blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: 'Datasheet (PDF)' });
    }
    blocks.push({
      type: 'text',
      text: `Datasheet text, extracted page by page (quote from this text and use these page numbers):\n\n${d.text}`,
      cache_control: { type: 'ephemeral' },
    });
    blocks.push({ type: 'text', text: prompt });
    return blocks;
  }

  async structured<T>(opts: { system: string; prompt: string; datasheet: DatasheetInput; schema: z.ZodType<T>; maxTokens?: number }): Promise<T> {
    try {
      // Streamed: a full pin table for a large part can run long, and the SDK refuses
      // non-streaming requests that might exceed its HTTP timeout.
      const res = await this.client.beta.messages.stream({
        model: this.model,
        max_tokens: opts.maxTokens ?? 64000,
        system: opts.system,
        output_config: { effort: 'medium', format: betaZodOutputFormat(opts.schema) },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{ role: 'user', content: await this.content(opts.datasheet, opts.prompt) }],
      }).finalMessage();
      if (res.stop_reason === 'refusal') throw new ProviderError(`the model declined: ${res.stop_details?.explanation ?? 'no reason given'}`);
      if (res.stop_reason === 'max_tokens') throw new ProviderError('the answer hit max_tokens before finishing; retry with a narrower request');
      if (!res.parsed_output) throw new ProviderError('the model returned no parseable output');
      return res.parsed_output as T;
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) {
        throw new ProviderError('Anthropic API rejected the credentials. Run `ant auth login` or set ANTHROPIC_API_KEY.');
      }
      if (e instanceof Anthropic.RateLimitError) throw new ProviderError('Anthropic API rate limit hit; retry shortly.');
      if (e instanceof Anthropic.APIError) throw new ProviderError(`Anthropic API error ${e.status}: ${e.message}`);
      // Raised by the client before any request when no credential is configured.
      if (e instanceof Error && /resolve authentication/i.test(e.message)) {
        throw new ProviderError('no Anthropic credentials found. Run `ant auth login` or set ANTHROPIC_API_KEY, or use --provider claude-code with a logged-in Claude Code.');
      }
      throw e;
    }
  }
}
