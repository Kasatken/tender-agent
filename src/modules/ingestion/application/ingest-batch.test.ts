import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { Tender, TenderKey } from '../domain/tender.ts';
import { tenderKeyId } from '../domain/tender.ts';
import { ingestBatch } from './ingest-batch.ts';
import type {
  BatchCommit,
  FetchRequest,
  SourceBatch,
  SourceCursor,
  SourceError,
  TenderSource,
  TenderStore,
} from './ports.ts';

const tender = (registryNumber: string, version: number, contentHash: string): Tender => ({
  key: { law: '44-FZ', registryNumber, version },
  title: `Закупка ${registryNumber}`,
  customer: { inn: '7700000000', name: 'Заказчик', regionCode: undefined },
  nmck: undefined,
  okpd2: [],
  ktru: [],
  deliveryRegionCodes: [],
  publishedAt: new Date('2026-11-01T00:00:00Z'),
  applicationDeadline: undefined,
  applicationSecurity: undefined,
  contractSecurity: undefined,
  documents: [],
  sourceUrl: `https://example.test/${registryNumber}`,
  contentHash,
});

class FakeSource implements TenderSource {
  readonly name = 'fake';
  readonly requests: FetchRequest[] = [];
  private readonly response: Result<SourceBatch, SourceError>;

  constructor(response: Result<SourceBatch, SourceError>) {
    this.response = response;
  }

  async fetchBatch(request: FetchRequest): Promise<Result<SourceBatch, SourceError>> {
    this.requests.push(request);
    return this.response;
  }
}

class MemoryStore implements TenderStore {
  readonly hashes = new Map<string, string>();
  readonly current = new Map<string, number>();
  readonly commits: BatchCommit[] = [];
  lookups = 0;
  cursor: SourceCursor | undefined = undefined;

  async loadCursor(): Promise<SourceCursor | undefined> {
    return this.cursor;
  }

  async findVersionHashes(keys: readonly TenderKey[]): Promise<ReadonlyMap<string, string>> {
    this.lookups += 1;
    const found = new Map<string, string>();
    for (const key of keys) {
      const hash = this.hashes.get(tenderKeyId(key));
      if (hash !== undefined) {
        found.set(tenderKeyId(key), hash);
      }
    }
    return found;
  }

  async findCurrentVersions(
    procurementIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    this.lookups += 1;
    const found = new Map<string, number>();
    for (const id of procurementIds) {
      const version = this.current.get(id);
      if (version !== undefined) {
        found.set(id, version);
      }
    }
    return found;
  }

  async commitBatch(commit: BatchCommit): Promise<void> {
    this.commits.push(commit);
    this.cursor = commit.cursor;
    for (const change of commit.changes) {
      this.hashes.set(tenderKeyId(change.tender.key), change.tender.contentHash);
      if (change.promoteToCurrent) {
        this.current.set(
          `${change.tender.key.law}:${change.tender.key.registryNumber}`,
          change.tender.key.version,
        );
      }
    }
  }
}

const batch = (tenders: readonly Tender[], position: string): Result<SourceBatch, SourceError> =>
  ok({ tenders, next: { position }, exhausted: false });

describe('ingestBatch', () => {
  it('inserts new versions, commits the cursor and emits one event per change', async () => {
    const store = new MemoryStore();
    const source = new FakeSource(batch([tender('1', 0, 'a'), tender('2', 0, 'b')], 'p1'));
    const summary = await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
    assert.deepEqual(summary, ok({ inserted: 2, updated: 0, unchanged: 0, exhausted: false }));
    assert.deepEqual(store.cursor, { position: 'p1' });
    assert.deepEqual(
      store.commits[0]?.events.map((event) => event.idempotencyKey),
      ['44-FZ:1:0:a', '44-FZ:2:0:b'],
    );
  });

  it('is idempotent when the same batch is replayed', async () => {
    const store = new MemoryStore();
    const source = new FakeSource(batch([tender('1', 0, 'a')], 'p1'));
    await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
    const replay = await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
    assert.deepEqual(replay, ok({ inserted: 0, updated: 0, unchanged: 1, exhausted: false }));
    assert.deepEqual(store.commits[1]?.events, []);
  });

  it('updates a version whose content changed and never demotes the current version', async () => {
    const store = new MemoryStore();
    store.hashes.set('44-FZ:1:1', 'old');
    store.current.set('44-FZ:1', 2);
    const source = new FakeSource(batch([tender('1', 1, 'new')], 'p2'));
    const summary = await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
    assert.deepEqual(summary, ok({ inserted: 0, updated: 1, unchanged: 0, exhausted: false }));
    assert.equal(store.commits[0]?.changes[0]?.promoteToCurrent, false);
    assert.equal(store.current.get('44-FZ:1'), 2);
  });

  it('keeps the last occurrence when a batch repeats a key', async () => {
    const store = new MemoryStore();
    const source = new FakeSource(batch([tender('1', 0, 'first'), tender('1', 0, 'second')], 'p1'));
    await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
    assert.equal(store.hashes.get('44-FZ:1:0'), 'second');
  });

  it('resumes from the stored cursor', async () => {
    const store = new MemoryStore();
    store.cursor = { position: 'saved' };
    const source = new FakeSource(batch([], 'next'));
    await ingestBatch(source, store, { law: '223-FZ', batchSize: 50 });
    assert.deepEqual(source.requests, [
      { law: '223-FZ', cursor: { position: 'saved' }, limit: 50 },
    ]);
  });

  it('returns source errors as values and commits nothing', async () => {
    const store = new MemoryStore();
    const failure: SourceError = { kind: 'source.unavailable', retryable: true, detail: 'timeout' };
    const result = await ingestBatch(new FakeSource(err(failure)), store, {
      law: '44-FZ',
      batchSize: 10,
    });
    assert.deepEqual(result, err(failure));
    assert.equal(store.commits.length, 0);
  });

  it('reads the store with two queries per batch, not two per tender', async () => {
    const store = new MemoryStore();
    const tenders = Array.from({ length: 50 }, (_, index) =>
      tender(String(index + 1), 0, `h${index}`),
    );
    await ingestBatch(new FakeSource(batch(tenders, 'p1')), store, {
      law: '44-FZ',
      batchSize: 100,
    });
    assert.equal(store.lookups, 2);
  });

  it('promotes only the newest of several versions in one batch', async () => {
    const store = new MemoryStore();
    const source = new FakeSource(
      batch([tender('1', 2, 'v2'), tender('1', 1, 'v1'), tender('1', 0, 'v0')], 'p1'),
    );
    await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
    const promoted = store.commits[0]?.changes
      .filter((change) => change.promoteToCurrent)
      .map((change) => change.tender.key.version);
    assert.deepEqual(promoted, [2]);
    assert.equal(store.current.get('44-FZ:1'), 2);
  });

  it('rejects an invalid batch size before touching the source', async () => {
    const store = new MemoryStore();
    const source = new FakeSource(batch([], 'p1'));
    const result = await ingestBatch(source, store, { law: '44-FZ', batchSize: 0 });
    assert.equal(result.ok ? undefined : result.error.kind, 'ingest.invalid_batch_size');
    assert.equal(source.requests.length, 0);
  });
});
