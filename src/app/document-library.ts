import type { DocumentPage } from '../modules/analysis/index.ts';
import type { Tender } from '../modules/ingestion/index.ts';
import type { DemoDocument } from './demo/notice.ts';
import type { DocumentLibrary } from './workspace.ts';

export const createDocumentLibrary = (documents: readonly DemoDocument[]): DocumentLibrary => {
  const documentsById = new Map(documents.map((document) => [document.documentId, document]));
  const fullTextByVersion = new Map<string, string>();

  const pagesOf = (tender: Tender): readonly string[] =>
    tender.documents.flatMap((reference) => documentsById.get(reference.documentId)?.pages ?? []);

  return {
    pages: (tender): readonly DocumentPage[] =>
      tender.documents.flatMap((reference) => {
        const document = documentsById.get(reference.documentId);
        return (document?.pages ?? []).map((text, index) => ({
          documentId: reference.documentId,
          documentName: document?.name ?? reference.fileName,
          page: index + 1,
          text,
        }));
      }),

    documentName: (documentId) => documentsById.get(documentId)?.name,

    pageText: (documentId, page) => documentsById.get(documentId)?.pages[page - 1],

    fullText: (tender) => {
      const versionKey = `${tender.key.law}:${tender.key.registryNumber}:${tender.contentHash}`;
      const cached = fullTextByVersion.get(versionKey);
      if (cached !== undefined) {
        return cached;
      }
      const text = [tender.title, ...pagesOf(tender)].join('\n');
      fullTextByVersion.set(versionKey, text);
      return text;
    },
  };
};
