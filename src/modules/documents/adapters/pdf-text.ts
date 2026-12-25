import { extractText, getDocumentProxy } from 'unpdf';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { ExtractedText, ExtractionError, ExtractionLimits } from '../domain/extracted-text.ts';
import { summarizePages } from '../domain/extracted-text.ts';
import { joinBrokenWords, tidyPageText } from '../domain/page-text.ts';

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

const quietAndWithoutImages = { verbosity: 0, maxImageSize: 1 };

const isPasswordProblem = (error: unknown): boolean =>
  error instanceof Error && error.name === 'PasswordException';

const pageText = async (document: PdfDocument, page: number): Promise<string> => {
  try {
    const { text } = await extractText(document, { pages: [page] });
    return joinBrokenWords(tidyPageText(text.join('\n')));
  } catch {
    return '';
  }
};

const readPages = async (
  document: PdfDocument,
  limits: ExtractionLimits,
): Promise<Result<ExtractedText, ExtractionError>> => {
  if (document.numPages > limits.maxPages) {
    return err({ kind: 'extraction.too_large' });
  }
  const pages: string[] = [];
  let chars = 0;
  for (let page = 1; page <= document.numPages; page += 1) {
    const text = await pageText(document, page);
    chars += text.length;
    if (chars > limits.maxChars) {
      return err({ kind: 'extraction.too_large' });
    }
    pages.push(text);
  }
  const text = summarizePages(pages, 'exact');
  return text === undefined ? err({ kind: 'extraction.no_text' }) : ok(text);
};

export const extractPdfText = async (
  file: Uint8Array,
  limits: ExtractionLimits,
): Promise<Result<ExtractedText, ExtractionError>> => {
  let document: PdfDocument;
  try {
    document = await getDocumentProxy(Uint8Array.from(file), quietAndWithoutImages);
  } catch (error) {
    return err({
      kind: isPasswordProblem(error) ? 'extraction.encrypted' : 'extraction.damaged',
    });
  }
  try {
    return await readPages(document, limits);
  } finally {
    await document.loadingTask.destroy();
  }
};
