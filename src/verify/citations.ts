import type { Citation, CitationCheck, CitationStatus } from '../schema.js';

/**
 * Re-find a model's quote in the PDF text. Text extraction and models both
 * disagree on dashes, quotes, ligatures, micro signs and spacing, so compare
 * on a normalized form, then on a spacing-free form, and only then give up.
 */
export function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐-―−–—]/g, '-')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[µμ]/g, 'u')
    .replace(/°/g, ' deg ')
    .replace(/[•·]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function squash(s: string): string {
  return normalize(s).replace(/[\s.]+/g, '');
}

function tokens(s: string): string[] {
  return normalize(s).split(/[^a-z0-9+\-%/]+/).filter((t) => t.length > 0);
}

/** Every token of the quote appears in order within a window of the page's tokens. */
function tokensInOrder(quote: string, page: string): boolean {
  const q = tokens(quote);
  if (q.length < 3) return false;
  const p = tokens(page);
  const window = q.length * 3 + 4;
  for (let start = 0; start < p.length; start++) {
    if (p[start] !== q[0]) continue;
    let qi = 1;
    for (let j = start + 1; j < p.length && j - start < window && qi < q.length; j++) if (p[j] === q[qi]) qi++;
    if (qi === q.length) return true;
  }
  return false;
}

export function matchOnPage(quote: string, page: string): 'exact' | 'fuzzy' | null {
  const q = normalize(quote);
  if (!q) return null;
  if (normalize(page).includes(q)) return 'exact';
  const qs = squash(quote);
  if (qs.length >= 4 && squash(page).includes(qs)) return 'fuzzy';
  if (tokensInOrder(quote, page)) return 'fuzzy';
  return null;
}

export function checkCitation(c: Citation, pages: string[], at: string): CitationCheck {
  const onPage = pages[c.page - 1];
  const hit = onPage !== undefined ? matchOnPage(c.quote, onPage) : null;
  if (hit) return { at, page: c.page, status: hit };
  for (let i = 0; i < pages.length; i++) {
    if (i === c.page - 1) continue;
    if (matchOnPage(c.quote, pages[i] ?? '')) return { at, page: c.page, status: 'wrong_page', foundOnPage: i + 1 };
  }
  return { at, page: c.page, status: 'not_found' };
}

export function isVerified(s: CitationStatus): boolean {
  return s === 'exact' || s === 'fuzzy' || s === 'wrong_page';
}
