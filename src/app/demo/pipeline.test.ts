import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FixtureTenderSource } from '../../modules/ingestion/adapters/fixture-tender-source.ts';
import type { Tender } from '../../modules/ingestion/index.ts';
import { procurementId, procurementLaws, syncTenders } from '../../modules/ingestion/index.ts';
import type { Storage } from '../storage.ts';
import { openStorage } from '../storage.ts';
import { buildDemoDataset } from './dataset.ts';
import { moscowParts } from './moscow-time.ts';
import { createDemoPipeline } from './pipeline.ts';

const now = (): Date => new Date('2026-12-25T09:00:00Z');
const tenderCount = 10;
const revised = '223-FZ:32615498765';

const loading = {
  policy: {
    batchSize: 100,
    maxBatches: 10,
    batchPauseMs: 0,
    maxAttempts: 1,
    baseDelayMs: 0,
    maxDelayMs: 0,
  },
  sleep: async (): Promise<void> => undefined,
  signal: new AbortController().signal,
};

const pipelineFor = ({ tenders, documents, analyses }: Storage) =>
  createDemoPipeline({
    ...loading,
    tenderCount,
    tenders,
    documents,
    analyses,
    quote: { minChars: 20 },
    now,
  });

const onlyCurrentEditions = (tenders: readonly Tender[]): readonly Tender[] => {
  const latest = new Map(tenders.map((tender) => [procurementId(tender.key), tender]));
  return [...latest.values()].map((tender) => ({ ...tender, key: { ...tender.key, version: 1 } }));
};

const versionsOf = async ({ tenders }: Storage): Promise<readonly number[]> =>
  (await tenders.listVersions(revised)).map(({ key }) => key.version);

describe('demo pipeline', () => {
  it('adds new editions to a database that an earlier release has filled today', async () => {
    const storage = openStorage(undefined, now);
    const dataset = buildDemoDataset(now(), tenderCount);
    const earlier = onlyCurrentEditions(dataset.tenders);
    await syncTenders(
      {
        ...loading,
        store: storage.tenders,
        source: new FixtureTenderSource(`demo ${moscowParts(now()).date}`, earlier),
      },
      procurementLaws,
    );
    assert.deepEqual(await versionsOf(storage), [1]);
    await pipelineFor(storage)();
    assert.deepEqual(await versionsOf(storage), [1, 2]);
    storage.close();
  });

  it('keeps the document of the current edition under the name it had before', () => {
    const { tenders } = buildDemoDataset(now(), tenderCount);
    const editions = tenders.filter(({ key }) => procurementId(key) === revised);
    assert.deepEqual(
      editions.map(({ key, documents }) => [key.version, documents[0]?.documentId]),
      [
        [1, '32615498765-notice-1'],
        [2, '32615498765-notice'],
      ],
    );
  });

  it('does not write the same data again after a restart', async () => {
    const storage = openStorage(undefined, now);
    await pipelineFor(storage)();
    const { revision } = await storage.tenders.changesSince(0, 1000);
    await pipelineFor(storage)();
    assert.equal((await storage.tenders.changesSince(revision, 1000)).tenders.length, 0);
    storage.close();
  });
});
