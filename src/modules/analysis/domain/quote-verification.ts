import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export type QuoteLocation = {
  readonly start: number;
  readonly end: number;
  readonly occurrences: number;
};

export type QuoteRejection =
  | { readonly kind: 'quote.too_short'; readonly length: number }
  | { readonly kind: 'quote.not_found' };

export type QuoteOptions = { readonly minChars: number };

export type CanonicalText = { readonly text: string; readonly origins: readonly number[] };

const invisible = new Set(['­', '​', '‌', '‍', '⁠', '﻿']);
const whitespace = /\s/u;

export const canonicalize = (source: string): CanonicalText => {
  let text = '';
  const origins: number[] = [];
  let pendingSpace = -1;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? '';
    if (invisible.has(char)) {
      continue;
    }
    if (whitespace.test(char)) {
      pendingSpace = pendingSpace === -1 ? index : pendingSpace;
      continue;
    }
    if (pendingSpace !== -1 && text.length > 0) {
      text += ' ';
      origins.push(pendingSpace);
    }
    pendingSpace = -1;
    text += char;
    origins.push(index);
  }
  return { text, origins };
};

const invisibleRun = new RegExp(`[${[...invisible].join('')}]+`, 'gu');
const whitespaceRun = /\s+/gu;

export const canonicalText = (source: string): string =>
  source.replace(invisibleRun, '').replace(whitespaceRun, ' ').trim();

const countOccurrences = (haystack: string, needle: string): number => {
  let count = 0;
  let from = haystack.indexOf(needle);
  while (from !== -1) {
    count += 1;
    from = haystack.indexOf(needle, from + 1);
  }
  return count;
};

export const locateQuoteIn = (
  page: CanonicalText,
  quote: string,
  options: QuoteOptions,
): Result<QuoteLocation, QuoteRejection> => {
  const needle = canonicalize(quote.normalize('NFC')).text;
  if (needle.length < options.minChars) {
    return err({ kind: 'quote.too_short', length: needle.length });
  }
  const at = page.text.indexOf(needle);
  if (at === -1) {
    return err({ kind: 'quote.not_found' });
  }
  const start = page.origins[at] ?? 0;
  const end = (page.origins[at + needle.length - 1] ?? start) + 1;
  return ok({ start, end, occurrences: countOccurrences(page.text, needle) });
};

export const locateQuote = (
  pageText: string,
  quote: string,
  options: QuoteOptions,
): Result<QuoteLocation, QuoteRejection> => locateQuoteIn(canonicalize(pageText), quote, options);
