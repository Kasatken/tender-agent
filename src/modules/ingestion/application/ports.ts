import type { Result } from '../../../kernel/result.ts';
import type { ProcurementLaw, Tender, TenderKey } from '../domain/tender.ts';
import type { PlannedWrite } from '../domain/version-upsert.ts';

export type SourceCursor = { readonly position: string };

export type SourceBatch = {
  readonly tenders: readonly Tender[];
  readonly next: SourceCursor;
  readonly exhausted: boolean;
};

export type SourceError =
  | { readonly kind: 'source.unavailable'; readonly retryable: true; readonly detail: string }
  | {
      readonly kind: 'source.rate_limited';
      readonly retryable: true;
      readonly retryAfterSeconds: number;
    }
  | { readonly kind: 'source.unauthorized'; readonly retryable: false }
  | {
      readonly kind: 'source.malformed_response';
      readonly retryable: false;
      readonly detail: string;
    };

export type FetchRequest = {
  readonly law: ProcurementLaw;
  readonly cursor: SourceCursor | undefined;
  readonly limit: number;
};

export interface TenderSource {
  readonly name: string;
  fetchBatch(request: FetchRequest): Promise<Result<SourceBatch, SourceError>>;
}

export type TenderChange = PlannedWrite;

export type TenderStoredEvent = {
  readonly type: 'tender.version_stored';
  readonly idempotencyKey: string;
  readonly key: TenderKey;
  readonly write: TenderChange['write'];
};

export type BatchCommit = {
  readonly sourceName: string;
  readonly law: ProcurementLaw;
  readonly changes: readonly TenderChange[];
  readonly events: readonly TenderStoredEvent[];
  readonly cursor: SourceCursor;
};

export interface TenderStore {
  loadCursor(sourceName: string, law: ProcurementLaw): Promise<SourceCursor | undefined>;
  findVersionHashes(keys: readonly TenderKey[]): Promise<ReadonlyMap<string, string>>;
  findCurrentVersions(procurementIds: readonly string[]): Promise<ReadonlyMap<string, number>>;
  commitBatch(commit: BatchCommit): Promise<void>;
}

export type InsertedVersion = { readonly procurementId: string; readonly revision: number };

export type CatalogChanges = {
  readonly tenders: readonly Tender[];
  readonly inserted: readonly InsertedVersion[];
  readonly revision: number;
};

export interface TenderCatalog {
  changesSince(revision: number, maxEvents: number): Promise<CatalogChanges>;
  findCurrent(procurementId: string): Promise<Tender | undefined>;
  listVersions(procurementId: string): Promise<readonly Tender[]>;
}
