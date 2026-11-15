import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export type ExtractedPage = { readonly number: number; readonly text: string };

export type ExtractedDocument = {
  readonly documentId: string;
  readonly pages: readonly ExtractedPage[];
};

export type Chunk = {
  readonly documentId: string;
  readonly page: number;
  readonly ordinal: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
};

export type ChunkingOptions = { readonly maxChars: number; readonly overlapChars: number };

export type ChunkingError = {
  readonly kind: 'chunking.invalid_options';
  readonly options: ChunkingOptions;
};

type Span = { readonly start: number; readonly end: number };

const preferredBreaks = ['\n\n', '\n', '. ', '; ', ', ', ' '];
const whitespace = /\s/u;

const isWhitespaceAt = (text: string, index: number): boolean => whitespace.test(text[index] ?? '');

const validOptions = (options: ChunkingOptions): boolean =>
  Number.isSafeInteger(options.maxChars) &&
  Number.isSafeInteger(options.overlapChars) &&
  options.maxChars >= 16 &&
  options.overlapChars >= 0 &&
  options.overlapChars * 2 < options.maxChars;

const findBreak = (text: string, start: number, hardEnd: number, maxChars: number): number => {
  if (hardEnd >= text.length) {
    return text.length;
  }
  const minimumEnd = start + Math.floor(maxChars / 2);
  const window = text.slice(minimumEnd, hardEnd);
  for (const marker of preferredBreaks) {
    const at = window.lastIndexOf(marker);
    if (at !== -1) {
      return minimumEnd + at + marker.length;
    }
  }
  return hardEnd;
};

const nextWordStart = (text: string, from: number, limit: number): number => {
  let cursor = from;
  while (cursor < limit && cursor > 0 && !isWhitespaceAt(text, cursor - 1)) {
    cursor += 1;
  }
  return cursor;
};

const trimSpan = (text: string, span: Span): Span => {
  let start = span.start;
  let end = span.end;
  while (start < end && isWhitespaceAt(text, start)) {
    start += 1;
  }
  while (end > start && isWhitespaceAt(text, end - 1)) {
    end -= 1;
  }
  return { start, end };
};

const pageSpans = (text: string, options: ChunkingOptions): readonly Span[] => {
  const spans: Span[] = [];
  let start = 0;
  while (start < text.length) {
    const end = findBreak(text, start, start + options.maxChars, options.maxChars);
    spans.push(trimSpan(text, { start, end }));
    if (end >= text.length) {
      break;
    }
    start = Math.max(nextWordStart(text, end - options.overlapChars, end), start + 1);
  }
  return spans.filter((span) => span.end > span.start);
};

export const chunkDocument = (
  document: ExtractedDocument,
  options: ChunkingOptions,
): Result<readonly Chunk[], ChunkingError> => {
  if (!validOptions(options)) {
    return err({ kind: 'chunking.invalid_options', options });
  }
  const spans = document.pages.flatMap((page) =>
    pageSpans(page.text, options).map((span) => ({ page, span })),
  );
  return ok(
    spans.map(({ page, span }, ordinal) => ({
      documentId: document.documentId,
      page: page.number,
      ordinal,
      start: span.start,
      end: span.end,
      text: page.text.slice(span.start, span.end),
    })),
  );
};
