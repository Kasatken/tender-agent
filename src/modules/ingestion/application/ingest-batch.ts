import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { ProcurementLaw } from '../domain/tender.ts';
import { procurementId, tenderKeyId } from '../domain/tender.ts';
import { dedupeByKeepingLast, planVersionWrites } from '../domain/version-upsert.ts';
import type {
  SourceError,
  TenderChange,
  TenderSource,
  TenderStore,
  TenderStoredEvent,
} from './ports.ts';

export type IngestionSummary = {
  readonly inserted: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly exhausted: boolean;
};

export type IngestBatchCommand = {
  readonly law: ProcurementLaw;
  readonly batchSize: number;
};

export type IngestError =
  | SourceError
  | {
      readonly kind: 'ingest.invalid_batch_size';
      readonly retryable: false;
      readonly batchSize: number;
    };

export const maxBatchSize = 1000;

const toEvent = (change: TenderChange): TenderStoredEvent => ({
  type: 'tender.version_stored',
  idempotencyKey: `${tenderKeyId(change.tender.key)}:${change.tender.contentHash}`,
  key: change.tender.key,
  write: change.write,
});

const countWrites = (changes: readonly TenderChange[], write: TenderChange['write']): number =>
  changes.filter((change) => change.write === write).length;

const validBatchSize = (size: number): boolean =>
  Number.isSafeInteger(size) && size > 0 && size <= maxBatchSize;

export const ingestBatch = async (
  source: TenderSource,
  store: TenderStore,
  command: IngestBatchCommand,
): Promise<Result<IngestionSummary, IngestError>> => {
  if (!validBatchSize(command.batchSize)) {
    return err({
      kind: 'ingest.invalid_batch_size',
      retryable: false,
      batchSize: command.batchSize,
    });
  }
  const cursor = await store.loadCursor(source.name, command.law);
  const fetched = await source.fetchBatch({ law: command.law, cursor, limit: command.batchSize });
  if (!fetched.ok) {
    return err(fetched.error);
  }
  const tenders = dedupeByKeepingLast(fetched.value.tenders);
  const [hashes, currentVersions] = await Promise.all([
    store.findVersionHashes(tenders.map((tender) => tender.key)),
    store.findCurrentVersions([...new Set(tenders.map((tender) => procurementId(tender.key)))]),
  ]);
  const changes = planVersionWrites(tenders, { hashes, currentVersions });
  await store.commitBatch({
    sourceName: source.name,
    law: command.law,
    changes,
    events: changes.map(toEvent),
    cursor: fetched.value.next,
  });
  return ok({
    inserted: countWrites(changes, 'insert'),
    updated: countWrites(changes, 'update'),
    unchanged: tenders.length - changes.length,
    exhausted: fetched.value.exhausted,
  });
};
