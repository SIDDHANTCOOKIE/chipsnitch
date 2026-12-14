import type { z } from 'zod';

/** What a provider receives: the datasheet as text (with page markers), and the PDF when it can take one. */
export interface DatasheetInput {
  /** Selected pages rendered with "=== page N ===" markers. */
  text: string;
  /** Absolute path to the PDF, for providers that read PDFs natively. */
  pdfPath?: string;
  pageCount: number;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  /** Run one structured request: system + user prompt over the datasheet, output validated by `schema`. */
  structured<T>(opts: { system: string; prompt: string; datasheet: DatasheetInput; schema: z.ZodType<T>; maxTokens?: number }): Promise<T>;
}

export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}
