import type { FileKind } from './file-kind.ts';

export type Pagination = 'exact' | 'approximate';

export type ExtractedText = {
  readonly pages: readonly string[];
  readonly pagination: Pagination;
  readonly unreadPages: readonly number[];
};

export type ExtractionLimits = {
  readonly maxFileBytes: number;
  readonly maxPages: number;
  readonly maxChars: number;
};

export type ExtractionError =
  | { readonly kind: 'extraction.unsupported_format'; readonly format: FileKind }
  | { readonly kind: 'extraction.encrypted' }
  | { readonly kind: 'extraction.no_text' }
  | { readonly kind: 'extraction.damaged' }
  | { readonly kind: 'extraction.too_large' }
  | { readonly kind: 'extraction.timed_out' }
  | { readonly kind: 'extraction.pdf_reader_missing' };

const minReadableChars = 10;
const minFamiliarShare = 0.8;
const meaningful = /[\p{L}\p{N}]/gu;
const familiar = /[\p{Script=Cyrillic}A-Za-z0-9\s\p{P}\p{Sc}№°±×÷=+<>|~^`]/gu;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

export const isReadablePage = (text: string): boolean =>
  count(text, meaningful) >= minReadableChars &&
  count(text, familiar) >= [...text].length * minFamiliarShare;

export const summarizePages = (
  pages: readonly string[],
  pagination: Pagination,
): ExtractedText | undefined => {
  const readable = pages.map(isReadablePage);
  if (!readable.includes(true)) {
    return undefined;
  }
  return {
    pages: pages.map((text, index) => (readable[index] === true ? text : '')),
    pagination,
    unreadPages: readable.flatMap((isReadable, index) => (isReadable ? [] : [index + 1])),
  };
};
