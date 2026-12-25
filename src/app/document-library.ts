import type { DocumentPage } from '../modules/analysis/index.ts';
import type { DocumentTextStore } from '../modules/documents/index.ts';
import type { Tender } from '../modules/ingestion/index.ts';

const documentIds = (tender: Tender): readonly string[] =>
  tender.documents.map((document) => document.documentId);

export class DocumentLibrary {
  private readonly store: DocumentTextStore;

  constructor(store: DocumentTextStore) {
    this.store = store;
  }

  names(tender: Tender): Promise<ReadonlyMap<string, string>> {
    return this.store.names(documentIds(tender));
  }

  async pages(tender: Tender): Promise<readonly DocumentPage[]> {
    const documents = await this.store.load(documentIds(tender));
    return documents.flatMap(({ documentId, name, pages }) =>
      pages.map((text, index) => ({ documentId, documentName: name, page: index + 1, text })),
    );
  }

  async fullText(tender: Tender): Promise<string> {
    const documents = await this.store.load(documentIds(tender));
    return [tender.title, ...documents.flatMap((document) => document.pages)].join('\n');
  }
}
