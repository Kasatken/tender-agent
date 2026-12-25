import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RegionCode } from '../../../kernel/classifiers.ts';
import type { Kopecks } from '../../../kernel/money.ts';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import { ingestBatch } from '../application/ingest-batch.ts';
import type { TenderCatalog, TenderStore } from '../application/ports.ts';
import type { Tender } from '../domain/tender.ts';
import { FixtureTenderSource } from './fixture-tender-source.ts';
import { MemoryTenderStore } from './memory-tender-store.ts';
import { ingestionSchema, SqliteTenderStore } from './sqlite-tender-store.ts';

type Store = TenderStore & TenderCatalog;

const now = () => new Date('2026-12-25T09:00:00Z');

const implementations: Readonly<Record<string, () => Store>> = {
  memory: () => new MemoryTenderStore(),
  sqlite: () => new SqliteTenderStore(openDatabase(inMemoryDatabase, [ingestionSchema]), now),
};

const bare: Tender = {
  key: { law: '44-FZ', registryNumber: '1', version: 0 },
  title: 'Поставка «ноутбуков»',
  customer: { inn: '7700000000', name: 'Заказчик', regionCode: undefined },
  nmck: undefined,
  okpd2: [],
  ktru: [],
  deliveryRegionCodes: [],
  publishedAt: new Date('2026-12-01T00:00:00Z'),
  applicationDeadline: undefined,
  applicationSecurity: undefined,
  contractSecurity: undefined,
  documents: [],
  sourceUrl: 'https://example.test/1',
  contentHash: 'a',
};

const full: Tender = {
  ...bare,
  customer: { ...bare.customer, regionCode: '77' as RegionCode },
  nmck: 9_007_199_254_740_991 as Kopecks,
  applicationDeadline: new Date('2027-01-10T06:00:00Z'),
  applicationSecurity: 0 as Kopecks,
  contractSecurity: 100 as Kopecks,
  documents: [{ documentId: 'd', fileName: 'Извещение.pdf', url: 'https://example.test/d' }],
};

const version = (registryNumber: string, number: number, contentHash: string): Tender => ({
  ...bare,
  key: { law: '44-FZ', registryNumber, version: number },
  contentHash,
});

const ingest = async (store: Store, name: string, tenders: readonly Tender[]) => {
  const source = new FixtureTenderSource(name, tenders);
  const result = await ingestBatch(source, store, { law: '44-FZ', batchSize: 100 });
  assert.ok(result.ok);
  return result.value;
};

const labels = (tenders: readonly Tender[]): string[] =>
  tenders
    .map(({ key, contentHash }) => `${key.registryNumber}:${key.version}:${contentHash}`)
    .sort();

for (const [name, create] of Object.entries(implementations)) {
  describe(`${name} tender store`, () => {
    it('returns tenders exactly as they were stored, dates and gaps included', async () => {
      for (const tender of [bare, full]) {
        const store = create();
        await ingest(store, 'one', [tender]);
        assert.deepEqual(await store.findCurrent('44-FZ:1'), tender);
        assert.deepEqual((await store.changesSince(0, 10)).tenders, [tender]);
      }
      assert.equal(await create().findCurrent('44-FZ:404'), undefined);
    });

    it('hands out changes in portions and then only what is new', async () => {
      const store = create();
      const tenders = ['1', '2', '3'].map((number) => version(number, 0, 'a'));
      await ingest(store, 'first', tenders);
      const portion = await store.changesSince(0, 2);
      assert.equal(portion.tenders.length, 2);
      const rest = await store.changesSince(portion.revision, 2);
      assert.deepEqual(labels(rest.tenders), ['3:0:a']);
      assert.deepEqual(await store.changesSince(rest.revision, 2), {
        tenders: [],
        inserted: [],
        revision: rest.revision,
      });
      await ingest(store, 'second', [version('2', 0, 'b')]);
      const update = await store.changesSince(rest.revision, 2);
      assert.deepEqual(labels(update.tenders), ['2:0:b']);
    });

    it('reports a change that restores earlier content', async () => {
      const store = create();
      await ingest(store, 'a', [version('1', 0, 'a')]);
      await ingest(store, 'b', [version('1', 0, 'b')]);
      const { revision } = await store.changesSince(0, 10);
      await ingest(store, 'c', [version('1', 0, 'a')]);
      assert.deepEqual(labels((await store.changesSince(revision, 10)).tenders), ['1:0:a']);
    });

    it('tells inserted versions from updates, even when they are already replaced', async () => {
      const store = create();
      await ingest(store, 'first', [version('1', 1, 'a'), version('2', 1, 'a')]);
      await ingest(store, 'edit', [version('1', 1, 'b')]);
      await ingest(store, 'revision', [version('1', 2, 'c'), version('3', 1, 'a')]);
      const inserted = [
        { procurementId: '44-FZ:1', revision: 1 },
        { procurementId: '44-FZ:2', revision: 2 },
        { procurementId: '44-FZ:1', revision: 4 },
        { procurementId: '44-FZ:3', revision: 5 },
      ];
      assert.deepEqual((await store.changesSince(0, 10)).inserted, inserted);
      const portion = await store.changesSince(1, 3);
      assert.deepEqual(portion.inserted, inserted.slice(1, 3));
      assert.deepEqual((await store.changesSince(portion.revision, 3)).inserted, inserted.slice(3));
      assert.deepEqual((await store.changesSince(2, 1)).inserted, []);
    });

    it('moves past late old versions without showing them', async () => {
      const store = create();
      await ingest(store, 'new', [version('1', 2, 'v2')]);
      const { revision } = await store.changesSince(0, 10);
      await ingest(store, 'late', [version('1', 1, 'v1')]);
      const late = await store.changesSince(revision, 10);
      assert.deepEqual(late.tenders, []);
      assert.ok(late.revision > revision);
      assert.equal((await store.findCurrent('44-FZ:1'))?.contentHash, 'v2');
    });

    it('lists every version of one tender from the oldest to the newest', async () => {
      const store = create();
      await ingest(store, 'new', [version('1', 3, 'c'), version('2', 1, 'x')]);
      await ingest(store, 'late', [version('1', 1, 'a')]);
      assert.deepEqual(
        (await store.listVersions('44-FZ:1')).map(({ key, contentHash }) => [
          key.version,
          contentHash,
        ]),
        [
          [1, 'a'],
          [3, 'c'],
        ],
      );
      assert.deepEqual(await store.listVersions('44-FZ:404'), []);
    });

    it('keeps one cursor per source and law and skips a replayed batch', async () => {
      const store = create();
      const tenders = [version('1', 0, 'a')];
      assert.equal((await ingest(store, 'one', tenders)).inserted, 1);
      assert.deepEqual(await store.loadCursor('one', '44-FZ'), { position: '1' });
      assert.equal(await store.loadCursor('one', '223-FZ'), undefined);
      assert.equal(await store.loadCursor('two', '44-FZ'), undefined);
      assert.deepEqual(await ingest(store, 'two', tenders), {
        inserted: 0,
        updated: 0,
        unchanged: 1,
        exhausted: true,
      });
    });
  });
}

describe('sqlite tender store transactions', () => {
  it('stores neither tenders nor the cursor when a batch fails halfway', async () => {
    const database = openDatabase(inMemoryDatabase, [ingestionSchema]);
    const store = new SqliteTenderStore(database, now);
    const unsaved = version('2', 0, 'a');
    const commit = {
      sourceName: 's',
      law: '44-FZ' as const,
      changes: [{ tender: version('1', 0, 'a'), write: 'insert' as const, promoteToCurrent: true }],
      events: [
        {
          type: 'tender.version_stored' as const,
          idempotencyKey: 'k',
          key: unsaved.key,
          write: 'insert' as const,
        },
      ],
      cursor: { position: '1' },
    };
    await assert.rejects(store.commitBatch(commit), /FOREIGN KEY/);
    assert.equal(await store.findCurrent('44-FZ:1'), undefined);
    assert.equal(await store.loadCursor('s', '44-FZ'), undefined);
  });
});
