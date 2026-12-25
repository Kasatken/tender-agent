import { createHash } from 'node:crypto';
import type { Result } from '../kernel/result.ts';
import { err, ok } from '../kernel/result.ts';
import type { Logger } from '../kernel/runtime.ts';
import type { ExtractionError, TextExtractor } from '../modules/documents/index.ts';
import type { Tender } from '../modules/ingestion/index.ts';
import { procurementId } from '../modules/ingestion/index.ts';
import type { DocumentLibrary } from './document-library.ts';

export type AttachmentFailure =
  ExtractionError | { readonly kind: 'attachment.too_many'; readonly limit: number };

export type AddedDocument = {
  readonly documentId: string;
  readonly pages: number;
  readonly unreadPages: readonly number[];
};

export type AttachmentsDeps = {
  readonly library: DocumentLibrary;
  readonly extractor: TextExtractor;
  readonly onChanged: () => void;
  readonly logger: Logger;
};

const maxAttachments = 20;

const documentIdOf = (file: Uint8Array): string =>
  `upload-${createHash('sha256').update(file).digest('hex').slice(0, 32)}`;

export class Attachments {
  private readonly deps: AttachmentsDeps;

  constructor(deps: AttachmentsDeps) {
    this.deps = deps;
  }

  async add(
    tender: Tender,
    name: string,
    file: Uint8Array,
  ): Promise<Result<AddedDocument, AttachmentFailure>> {
    const { library, extractor, onChanged, logger } = this.deps;
    const documentId = documentIdOf(file);
    const attached = library.attachedTo(tender);
    if (attached.length >= maxAttachments && !attached.includes(documentId)) {
      return err({ kind: 'attachment.too_many', limit: maxAttachments });
    }
    const startedAt = performance.now();
    const extracted = await extractor.extract(file);
    const details = {
      procurementId: procurementId(tender.key),
      bytes: file.length,
      durationMs: Math.round(performance.now() - startedAt),
    };
    if (!extracted.ok) {
      logger.warn('document.unreadable', { ...details, kind: extracted.error.kind });
      return extracted;
    }
    const { pages, unreadPages } = extracted.value;
    await library.attach(tender, { documentId, name, ...extracted.value });
    onChanged();
    logger.info('document.attached', {
      ...details,
      pages: pages.length,
      unreadPages: unreadPages.length,
    });
    return ok({ documentId, pages: pages.length, unreadPages });
  }

  async remove(tender: Tender, documentId: string): Promise<boolean> {
    const isRemoved = await this.deps.library.detach(tender, documentId);
    if (isRemoved) {
      this.deps.onChanged();
      this.deps.logger.info('document.detached', { procurementId: procurementId(tender.key) });
    }
    return isRemoved;
  }
}
