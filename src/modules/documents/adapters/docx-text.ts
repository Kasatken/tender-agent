import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { ArchiveLimits } from '../domain/archive-limits.ts';
import { checkArchive } from '../domain/archive-limits.ts';
import type { ExtractedText, ExtractionError, ExtractionLimits } from '../domain/extracted-text.ts';
import { summarizePages } from '../domain/extracted-text.ts';
import { wordMainPart } from '../domain/file-kind.ts';
import { splitByLength, tidyPageText } from '../domain/page-text.ts';
import type { WordprocessingText } from '../domain/wordprocessing-text.ts';
import { readWordprocessingText } from '../domain/wordprocessing-text.ts';
import type { ZipEntry } from './zip-reader.ts';
import { readZipEntry } from './zip-reader.ts';

const mebibyte = 1024 * 1024;
const archiveLimits: ArchiveLimits = {
  maxEntries: 5000,
  maxEntryBytes: 64 * mebibyte,
  maxTotalBytes: 256 * mebibyte,
  maxCompressionRatio: 250,
};
const typicalPageChars = 3000;
const noteParts = /^word\/(?:footnotes|endnotes)\d*\.xml$/;

const decodeXml = (content: Buffer): string => {
  const [first, second] = content;
  const isUtf16 = (first === 0xff && second === 0xfe) || (first === 0x3c && second === 0);
  return new TextDecoder(isUtf16 ? 'utf-16le' : 'utf-8').decode(content);
};

const readPart = (file: Buffer, entry: ZipEntry): Result<WordprocessingText, ExtractionError> => {
  const content = readZipEntry(file, entry, archiveLimits.maxEntryBytes);
  if (!content.ok) {
    const isTooLarge = content.error === 'zip.too_large';
    const isEncrypted = content.error === 'zip.encrypted';
    return err({
      kind: isTooLarge
        ? 'extraction.too_large'
        : isEncrypted
          ? 'extraction.encrypted'
          : 'extraction.damaged',
    });
  }
  const text = readWordprocessingText(decodeXml(content.value));
  return text === undefined ? err({ kind: 'extraction.damaged' }) : ok(text);
};

const pagesOf = ({ pages, hasPageBreaks }: WordprocessingText): readonly string[] =>
  hasPageBreaks ? pages : pages.flatMap((page) => splitByLength(page, typicalPageChars));

export const extractDocxText = (
  file: Buffer,
  entries: readonly ZipEntry[],
  limits: ExtractionLimits,
): Result<ExtractedText, ExtractionError> => {
  if (!checkArchive(entries, archiveLimits).ok) {
    return err({ kind: 'extraction.too_large' });
  }
  const main = entries.find((entry) => wordMainPart.test(entry.name));
  if (main === undefined) {
    return err({ kind: 'extraction.damaged' });
  }
  const pages: string[] = [];
  for (const entry of [main, ...entries.filter(({ name }) => noteParts.test(name))]) {
    const part = readPart(file, entry);
    if (!part.ok) {
      return part;
    }
    pages.push(...pagesOf(part.value));
  }
  const tidy = pages.map(tidyPageText).filter((page) => page !== '');
  const chars = tidy.reduce((sum, page) => sum + page.length, 0);
  if (tidy.length > limits.maxPages || chars > limits.maxChars) {
    return err({ kind: 'extraction.too_large' });
  }
  const text = summarizePages(tidy, 'approximate');
  return text === undefined ? err({ kind: 'extraction.no_text' }) : ok(text);
};
