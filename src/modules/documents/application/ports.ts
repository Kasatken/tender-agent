import type { Result } from '../../../kernel/result.ts';
import type { ExtractedText, ExtractionError, Pagination } from '../domain/extracted-text.ts';

export type DocumentText = ExtractedText & { readonly documentId: string; readonly name: string };

export type DocumentSummary = {
  readonly documentId: string;
  readonly name: string;
  readonly pagination: Pagination;
  readonly pageCount: number;
  readonly unreadPages: readonly number[];
};

export interface DocumentTextStore {
  save(documents: readonly DocumentText[]): Promise<void>;
  load(documentIds: readonly string[]): Promise<readonly DocumentText[]>;
  describe(documentIds: readonly string[]): Promise<ReadonlyMap<string, DocumentSummary>>;
}

export interface AttachmentStore {
  listAttachments(): Promise<ReadonlyMap<string, readonly string[]>>;
  attach(procurementId: string, documentId: string): Promise<void>;
  detach(procurementId: string, documentId: string): Promise<void>;
}

export interface TextExtractor {
  extract(file: Uint8Array): Promise<Result<ExtractedText, ExtractionError>>;
}
