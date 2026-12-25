import { createHash } from 'node:crypto';
import type { DocumentPage } from '../modules/analysis/index.ts';
import type {
  AttachmentStore,
  DocumentSummary,
  DocumentText,
  DocumentTextStore,
} from '../modules/documents/index.ts';
import type { Tender } from '../modules/ingestion/index.ts';
import { procurementId } from '../modules/ingestion/index.ts';

export type TenderDocument = {
  readonly documentId: string;
  readonly name: string;
  readonly url: string | undefined;
  readonly isAttached: boolean;
  readonly summary: DocumentSummary | undefined;
};

type Store = DocumentTextStore & AttachmentStore;

export class DocumentLibrary {
  private readonly store: Store;
  private attached: ReadonlyMap<string, readonly string[]>;

  private constructor(store: Store, attached: ReadonlyMap<string, readonly string[]>) {
    this.store = store;
    this.attached = attached;
  }

  static async open(store: Store): Promise<DocumentLibrary> {
    return new DocumentLibrary(store, await store.listAttachments());
  }

  attachedTo(tender: Tender): readonly string[] {
    return this.attached.get(procurementId(tender.key)) ?? [];
  }

  contentKey(tender: Tender): string {
    const attached = this.attachedTo(tender);
    if (attached.length === 0) {
      return tender.contentHash;
    }
    const digest = createHash('sha256')
      .update([...attached].sort().join('\n'))
      .digest('hex');
    return `${tender.contentHash}+${digest.slice(0, 16)}`;
  }

  async documents(tender: Tender): Promise<readonly TenderDocument[]> {
    const attached = this.attachedTo(tender);
    const summaries = await this.store.describe(this.idsOf(tender));
    return [
      ...tender.documents.map(({ documentId, fileName, url }) => {
        const summary = summaries.get(documentId);
        return { documentId, name: summary?.name ?? fileName, url, isAttached: false, summary };
      }),
      ...attached.map((documentId) => {
        const summary = summaries.get(documentId);
        const name = summary?.name ?? documentId;
        return { documentId, name, url: undefined, isAttached: true, summary };
      }),
    ];
  }

  async pages(tender: Tender): Promise<readonly DocumentPage[]> {
    const documents = await this.store.load(this.idsOf(tender));
    return documents.flatMap(({ documentId, name, pages }) =>
      pages
        .map((text, index) => ({ documentId, documentName: name, page: index + 1, text }))
        .filter((page) => page.text !== ''),
    );
  }

  async documentation(tender: Tender): Promise<string> {
    return (await this.pages(tender)).map((page) => page.text).join('\n');
  }

  async searchableText(tender: Tender): Promise<string> {
    return `${tender.title}\n${await this.documentation(tender)}`;
  }

  async unreadPages(tender: Tender): Promise<number> {
    const summaries = await this.store.describe(this.idsOf(tender));
    return [...summaries.values()].reduce((sum, { unreadPages }) => sum + unreadPages.length, 0);
  }

  async attach(tender: Tender, document: DocumentText): Promise<void> {
    await this.store.save([document]);
    await this.store.attach(procurementId(tender.key), document.documentId);
    this.attached = await this.store.listAttachments();
  }

  async detach(tender: Tender, documentId: string): Promise<boolean> {
    if (!this.attachedTo(tender).includes(documentId)) {
      return false;
    }
    await this.store.detach(procurementId(tender.key), documentId);
    this.attached = await this.store.listAttachments();
    return true;
  }

  private idsOf(tender: Tender): readonly string[] {
    return [...tender.documents.map((document) => document.documentId), ...this.attachedTo(tender)];
  }
}
