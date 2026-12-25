import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { ProcurementLaw } from '../domain/tender.ts';
import type { FetchRequest, SourceBatch, SourceError, TenderSource, TenderStore } from './ports.ts';
import type { SyncPolicy } from './sync-tenders.ts';
import { syncTenders } from './sync-tenders.ts';

const policy: SyncPolicy = {
  batchSize: 10,
  maxBatches: 20,
  batchPauseMs: 0,
  maxAttempts: 4,
  baseDelayMs: 1000,
  maxDelayMs: 60_000,
};

const emptyStore: TenderStore = {
  loadCursor: async () => undefined,
  findVersionHashes: async () => new Map(),
  findCurrentVersions: async () => new Map(),
  commitBatch: async () => undefined,
};

type Reply = Result<SourceBatch, SourceError>;

const more: Reply = ok({ tenders: [], next: { position: 'p' }, exhausted: false });
const last: Reply = ok({ tenders: [], next: { position: 'p' }, exhausted: true });
const down: Reply = err({ kind: 'source.unavailable', retryable: true, detail: 'timeout' });
const limited = (seconds: number): Reply =>
  err({ kind: 'source.rate_limited', retryable: true, retryAfterSeconds: seconds });
const unauthorized: Reply = err({ kind: 'source.unauthorized', retryable: false });

const run = async (
  script: Partial<Record<ProcurementLaw, readonly Reply[]>>,
  overrides: { policy?: Partial<SyncPolicy>; onSleep?: (controller: AbortController) => void } = {},
) => {
  const controller = new AbortController();
  const requests: ProcurementLaw[] = [];
  const delays: number[] = [];
  const queues = new Map(Object.entries(script).map(([law, replies]) => [law, [...replies]]));
  const source: TenderSource = {
    name: 'scripted',
    fetchBatch: async ({ law }: FetchRequest) => {
      requests.push(law);
      return queues.get(law)?.shift() ?? last;
    },
  };
  const reports = await syncTenders(
    {
      source,
      store: emptyStore,
      policy: { ...policy, ...overrides.policy },
      signal: controller.signal,
      sleep: async (milliseconds) => {
        if (milliseconds > 0) {
          delays.push(milliseconds);
          overrides.onSleep?.(controller);
        }
      },
    },
    ['44-FZ', '223-FZ'],
  );
  return { reports, requests, delays };
};

describe('syncTenders', () => {
  it('reads every law until the source has nothing more', async () => {
    const { reports, requests } = await run({ '44-FZ': [more, more, last] });
    assert.deepEqual(requests, ['44-FZ', '44-FZ', '44-FZ', '223-FZ']);
    assert.ok(reports.every((report) => report.caughtUp && report.failure === undefined));
  });

  it('retries temporary failures with growing pauses', async () => {
    const { reports, delays } = await run({ '44-FZ': [down, down, limited(7), last] });
    assert.deepEqual(delays, [1000, 2000, 7000]);
    assert.equal(reports[0]?.caughtUp, true);
  });

  it('gives up on a law without losing the other one', async () => {
    const outage = await run({ '44-FZ': [down, down, down, down, last] });
    assert.equal(outage.reports[0]?.failure?.kind, 'source.unavailable');
    assert.equal(outage.reports[1]?.caughtUp, true);

    const revoked = await run({ '44-FZ': [unauthorized, last] });
    assert.equal(revoked.reports[0]?.failure?.kind, 'source.unauthorized');
    assert.deepEqual(revoked.delays, []);
  });

  it('leaves a long rate limit to the next run instead of waiting it out', async () => {
    const { reports, delays } = await run({ '44-FZ': [limited(3600), last] });
    assert.equal(reports[0]?.failure?.kind, 'source.rate_limited');
    assert.deepEqual(delays, []);
  });

  it('stops after the batch limit when the source never ends', async () => {
    const endless = Array.from({ length: 50 }, () => more);
    const { reports, requests } = await run({ '44-FZ': endless }, { policy: { maxBatches: 3 } });
    assert.equal(requests.filter((law) => law === '44-FZ').length, 3);
    assert.equal(reports[0]?.caughtUp, false);
  });

  it('stops promptly on shutdown', async () => {
    const { requests } = await run(
      { '44-FZ': [down, last] },
      { onSleep: (controller) => controller.abort() },
    );
    assert.deepEqual(requests, ['44-FZ']);
  });
});
