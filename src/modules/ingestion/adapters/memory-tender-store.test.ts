import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ingestBatch } from '../application/ingest-batch.ts';
import type { Tender } from '../domain/tender.ts';
import { FixtureTenderSource } from './fixture-tender-source.ts';
import { MemoryTenderStore } from './memory-tender-store.ts';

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

describe('memory tender store with fixture source', () => {
  it('pages through the source and exposes only current versions', async () => {
    const store = new MemoryTenderStore();
    const source = new FixtureTenderSource('fixture', [
      tender('1', 0, 'a'),
      tender('1', 1, 'b'),
      tender('2', 0, 'c'),
    ]);
    const first = await ingestBatch(source, store, { law: '44-FZ', batchSize: 2 });
    const second = await ingestBatch(source, store, { law: '44-FZ', batchSize: 2 });
    assert.ok(first.ok && !first.value.exhausted);
    assert.ok(second.ok && second.value.exhausted);
    const { tenders, revision } = await store.changesSince(0, 100);
    assert.deepEqual(
      tenders.map((item) => `${item.key.registryNumber}:${item.key.version}`).sort(),
      ['1:1', '2:0'],
    );
    assert.equal((await store.findCurrent('44-FZ:1'))?.contentHash, 'b');
    assert.equal(revision, 3);
    assert.deepEqual(await store.changesSince(revision, 100), {
      tenders: [],
      inserted: [],
      revision,
    });
  });

  it('reports a cursor it cannot read as a malformed response', async () => {
    const source = new FixtureTenderSource('fixture', []);
    const result = await source.fetchBatch({ law: '44-FZ', cursor: { position: 'x' }, limit: 10 });
    assert.equal(result.ok ? undefined : result.error.kind, 'source.malformed_response');
  });
});
