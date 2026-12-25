import type { Result } from '../../../kernel/result.ts';
import { err } from '../../../kernel/result.ts';
import type { ExtractedText, ExtractionError, ExtractionLimits } from '../domain/extracted-text.ts';
import { classifyZipContainer, detectByMagic } from '../domain/file-kind.ts';
import { extractDocxText } from './docx-text.ts';
import { listZipEntries } from './zip-reader.ts';

type Extraction = Result<ExtractedText, ExtractionError>;

const pdfHeaderWithin = 1024;

const startOfPdf = (file: Buffer): number =>
  file.subarray(0, pdfHeaderWithin).indexOf('%PDF-', 0, 'latin1');

const readPdf = async (file: Buffer, limits: ExtractionLimits): Promise<Extraction> => {
  const reader = await import('./pdf-text.ts').catch(() => undefined);
  return reader === undefined
    ? err({ kind: 'extraction.pdf_reader_missing' })
    : reader.extractPdfText(file, limits);
};

export const extractFileText = async (
  bytes: Uint8Array,
  limits: ExtractionLimits,
): Promise<Extraction> => {
  if (bytes.length > limits.maxFileBytes) {
    return err({ kind: 'extraction.too_large' });
  }
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (startOfPdf(file) !== -1) {
    return readPdf(file, limits);
  }
  const format = detectByMagic(file);
  if (format !== 'zip') {
    return err({ kind: 'extraction.unsupported_format', format });
  }
  const entries = listZipEntries(file);
  if (entries === undefined) {
    return err({ kind: 'extraction.damaged' });
  }
  const container = classifyZipContainer(entries.map((entry) => entry.name));
  return container === 'docx'
    ? extractDocxText(file, entries, limits)
    : err({ kind: 'extraction.unsupported_format', format: container });
};
