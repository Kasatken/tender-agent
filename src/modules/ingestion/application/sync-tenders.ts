import type { Result } from '../../../kernel/result.ts';
import type { Sleep } from '../../../kernel/runtime.ts';
import type { ProcurementLaw } from '../domain/tender.ts';
import type { IngestError, IngestionSummary } from './ingest-batch.ts';
import { ingestBatch } from './ingest-batch.ts';
import type { TenderSource, TenderStore } from './ports.ts';

export type SyncPolicy = {
  readonly batchSize: number;
  readonly maxBatches: number;
  readonly batchPauseMs: number;
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
};

export type SyncDeps = {
  readonly source: TenderSource;
  readonly store: TenderStore;
  readonly policy: SyncPolicy;
  readonly sleep: Sleep;
  readonly signal: AbortSignal;
};

export type LawSyncReport = {
  readonly law: ProcurementLaw;
  readonly inserted: number;
  readonly updated: number;
  readonly unchanged: number;
  readonly caughtUp: boolean;
  readonly failure: IngestError | undefined;
};

const retryDelayMs = (error: IngestError, attempt: number, policy: SyncPolicy): number =>
  error.kind === 'source.rate_limited'
    ? error.retryAfterSeconds * 1000
    : Math.min(policy.baseDelayMs * 2 ** (attempt - 1), policy.maxDelayMs);

const ingestWithRetries = async (
  { source, store, policy, sleep, signal }: SyncDeps,
  law: ProcurementLaw,
): Promise<Result<IngestionSummary, IngestError>> => {
  for (let attempt = 1; ; attempt += 1) {
    const result = await ingestBatch(source, store, { law, batchSize: policy.batchSize });
    if (result.ok || !result.error.retryable || attempt >= policy.maxAttempts) {
      return result;
    }
    const delay = retryDelayMs(result.error, attempt, policy);
    if (delay > policy.maxDelayMs) {
      return result;
    }
    await sleep(delay, signal);
    if (signal.aborted) {
      return result;
    }
  }
};

const syncLaw = async (deps: SyncDeps, law: ProcurementLaw): Promise<LawSyncReport> => {
  const { policy, sleep, signal } = deps;
  let report: LawSyncReport = {
    law,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    caughtUp: false,
    failure: undefined,
  };
  for (let batch = 0; batch < policy.maxBatches && !signal.aborted; batch += 1) {
    const result = await ingestWithRetries(deps, law);
    if (!result.ok) {
      return { ...report, failure: result.error };
    }
    report = {
      ...report,
      inserted: report.inserted + result.value.inserted,
      updated: report.updated + result.value.updated,
      unchanged: report.unchanged + result.value.unchanged,
      caughtUp: result.value.exhausted,
    };
    if (report.caughtUp) {
      return report;
    }
    await sleep(policy.batchPauseMs, signal);
  }
  return report;
};

export const syncTenders = async (
  deps: SyncDeps,
  laws: readonly ProcurementLaw[],
): Promise<readonly LawSyncReport[]> => {
  const reports: LawSyncReport[] = [];
  for (const law of laws) {
    reports.push(await syncLaw(deps, law));
  }
  return reports;
};
