import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { Okpd2Code, RegionCode } from '../kernel/classifiers.ts';
import type { Kopecks } from '../kernel/money.ts';
import type { StoredAnalysis } from '../modules/analysis/index.ts';
import { verifyAnalysis } from '../modules/analysis/index.ts';
import { FixtureTenderSource } from '../modules/ingestion/adapters/fixture-tender-source.ts';
import type { Tender } from '../modules/ingestion/index.ts';
import { ingestBatch } from '../modules/ingestion/index.ts';
import type { ProfileInput } from '../modules/profiles/index.ts';
import { updateProfile } from '../modules/profiles/index.ts';
import { DocumentLibrary } from './document-library.ts';
import type { FeedQuery } from './feed/feed.ts';
import { KeywordCoverage } from './feed/keyword-coverage.ts';
import { TenderIndex } from './feed/tender-index.ts';
import { silentLogger } from './logger.ts';
import { openStorage } from './storage.ts';
import { Workspace } from './workspace.ts';

const start = new Date('2026-12-25T09:00:00Z');
const hour = 3_600_000;
const hoursLater = (hours: number): Date => new Date(start.getTime() + hours * hour);

const tender = (number: string, overrides: Partial<Tender> = {}): Tender => ({
  key: { law: '44-FZ', registryNumber: number, version: 1 },
  title: `Поставка № ${number}`,
  customer: { inn: '7700000000', name: 'Заказчик', regionCode: '77' as RegionCode },
  nmck: 100_000 as Kopecks,
  okpd2: ['26.20' as Okpd2Code],
  ktru: [],
  deliveryRegionCodes: [],
  publishedAt: start,
  applicationDeadline: hoursLater(100),
  applicationSecurity: undefined,
  contractSecurity: undefined,
  documents: [],
  sourceUrl: 'https://example.test',
  contentHash: `hash-${number}`,
  ...overrides,
});

const profile: ProfileInput = {
  tenantId: 't',
  okpd2: ['26.20'],
  ktru: [],
  regions: ['77'],
  nmckMinKopecks: undefined,
  nmckMaxKopecks: undefined,
  keywords: ['ноутбук'],
  credentials: [],
};

const everything: FeedQuery = {
  law: undefined,
  onlyRelevant: false,
  state: undefined,
  text: '',
  sort: 'score',
  limit: 100,
  offset: 0,
};

const analysis: StoredAnalysis = {
  report: verifyAnalysis(
    { requirements: [], documents: [], deadlines: [], securities: [], risks: [] },
    () => undefined,
    { minChars: 20 },
  ),
  malformedMandatory: 0,
  source: { kind: 'demo' },
};

const setup = async (
  tenders: readonly Tender[],
  beforeReading: () => Promise<void> = async () => undefined,
) => {
  let clock = start;
  const now = () => clock;
  const storage = openStorage(undefined, now);
  const read: string[] = [];
  let batches = 0;
  const store = async (items: readonly Tender[]): Promise<void> => {
    batches += 1;
    const source = new FixtureTenderSource(`batch ${batches}`, items);
    const result = await ingestBatch(source, storage.tenders, { law: '44-FZ', batchSize: 100 });
    assert.ok(result.ok);
  };
  await store(tenders);
  assert.ok((await updateProfile(storage.profiles, profile)).ok);
  const workspace = new Workspace({
    tenantId: 't',
    index: new TenderIndex(storage.tenders),
    coverage: new KeywordCoverage(async (item) => {
      read.push(item.key.registryNumber);
      await beforeReading();
      return `${item.title} ноутбук`;
    }),
    library: await DocumentLibrary.open(storage.documents),
    profiles: storage.profiles,
    analyses: storage.analyses,
    logger: silentLogger,
    now,
  });
  const visible = async (query: Partial<FeedQuery> = {}): Promise<string[]> => {
    const { entries } = (await workspace.feed()).page({ ...everything, ...query }, clock);
    return entries.map((entry) => entry.tender.key.registryNumber);
  };
  return {
    workspace,
    storage,
    store,
    read,
    visible,
    passTime: (moment: Date) => {
      clock = moment;
    },
  };
};

describe('workspace', () => {
  it('reads documentation once, and only for tenders that pass the hard criteria', async () => {
    const { workspace, read, store } = await setup([
      tender('1'),
      tender('2', { okpd2: ['41.20' as Okpd2Code] }),
    ]);
    await workspace.feed();
    assert.deepEqual(read, ['1']);
    workspace.invalidate();
    await workspace.feed();
    assert.deepEqual(read, ['1']);
    await store([tender('1', { contentHash: 'changed' })]);
    await workspace.refresh();
    assert.deepEqual(read, ['1', '1']);
  });

  it('keeps answering from the previous ranking while a new one is prepared', async () => {
    const { workspace, store, visible } = await setup([tender('1')]);
    assert.deepEqual(await visible(), ['1']);
    await store([tender('2')]);
    assert.deepEqual(await visible(), ['1']);
    await workspace.refresh();
    assert.deepEqual((await visible()).sort(), ['1', '2']);
  });

  it('does no work while nothing has changed', async () => {
    const { workspace } = await setup([tender('1')]);
    const first = await workspace.feed();
    await workspace.refresh();
    assert.equal(await workspace.feed(), first);
  });

  it('drops a tender from the relevant ones at the very moment its deadline passes', async () => {
    const { workspace, visible, passTime } = await setup([
      tender('soon', { applicationDeadline: hoursLater(1) }),
      tender('later', { applicationDeadline: hoursLater(5) }),
    ]);
    assert.deepEqual(await visible({ onlyRelevant: true }), ['soon', 'later']);
    passTime(new Date(hoursLater(1).getTime() - 1));
    assert.deepEqual(await visible({ onlyRelevant: true }), ['soon', 'later']);
    passTime(hoursLater(1));
    assert.deepEqual(await visible({ onlyRelevant: true }), ['later']);
    passTime(hoursLater(24));
    assert.equal((await workspace.digest(10)).total, 0);
    assert.deepEqual(await workspace.upcomingDeadlines(), []);
  });

  it('applies a saved profile at once, even when an older ranking finishes later', async () => {
    const gates: (() => void)[] = [];
    const blocked = () => new Promise<void>((resolve) => gates.push(resolve));
    const { workspace, visible, read } = await setup(
      [tender('1'), tender('2', { okpd2: ['41.20' as Okpd2Code] })],
      blocked,
    );
    const reading = async (number: string): Promise<void> => {
      for (let turn = 0; turn < 1000 && !read.includes(number); turn += 1) {
        await nextTurn();
      }
      assert.ok(read.includes(number), `documentation of ${number} was never read`);
    };
    const outdated = workspace.feed();
    await reading('1');
    assert.ok((await workspace.saveProfile({ ...profile, okpd2: ['41.20'] })).ok);
    const answer = visible({ onlyRelevant: true });
    await reading('2');
    gates[1]?.();
    assert.deepEqual(await answer, ['2']);
    gates[0]?.();
    await outdated;
    assert.deepEqual(await visible({ onlyRelevant: true }), ['2']);
  });

  it('never shows an analysis of the previous documentation for a changed tender', async () => {
    const { workspace, storage, store } = await setup([tender('1')]);
    await storage.analyses.save({ procurementId: '44-FZ:1', contentHash: 'hash-1' }, analysis);
    assert.equal((await workspace.entry('44-FZ:1'))?.readiness.state, 'manual');
    await store([tender('1', { contentHash: 'changed' })]);
    await workspace.refresh();
    const entry = await workspace.entry('44-FZ:1');
    assert.equal(entry?.readiness.state, 'not_analyzed');
    assert.equal(entry?.analysis, undefined);
  });

  it('marks a tender as changed when it has two editions, whichever arrives first', async () => {
    const edition = (number: string, version: number): Tender =>
      tender(number, {
        key: { law: '44-FZ', registryNumber: number, version },
        contentHash: `hash-${number}-${version}`,
      });
    const { workspace, store } = await setup([edition('1', 1), edition('2', 2), edition('3', 1)]);
    const revised = async (): Promise<string[]> =>
      (await workspace.feed()).relevant
        .filter((entry) => entry.isRevised)
        .map((entry) => entry.tender.key.registryNumber)
        .sort();
    assert.deepEqual(await revised(), []);
    await store([edition('1', 2), edition('2', 1)]);
    await workspace.refresh();
    assert.deepEqual(await revised(), ['1', '2']);
    await store([{ ...edition('3', 1), contentHash: 'corrected' }]);
    await workspace.refresh();
    assert.deepEqual(await revised(), ['1', '2']);
  });

  it('gives the bot a short digest with the full count', async () => {
    const { workspace } = await setup(['1', '2', '3'].map((number) => tender(number)));
    const digest = await workspace.digest(2);
    assert.equal(digest.entries.length, 2);
    assert.equal(digest.total, 3);
    assert.equal((await workspace.upcomingDeadlines()).length, 3);
  });
});

describe('feed', () => {
  const mixed = [
    tender('cheap', { nmck: 1_000 as Kopecks, applicationDeadline: hoursLater(10) }),
    tender('dear', { nmck: 9_000 as Kopecks, applicationDeadline: hoursLater(200) }),
    tender('open', { nmck: undefined, applicationDeadline: undefined }),
    tender('closed', { nmck: 5_000 as Kopecks, applicationDeadline: hoursLater(-1) }),
    tender('foreign', {
      nmck: 7_000 as Kopecks,
      okpd2: [],
      applicationDeadline: hoursLater(20),
      title: 'Ремонт ёлочных гирлянд',
    }),
  ];

  it('sorts the whole list, not only the page on screen', async () => {
    const { visible } = await setup(mixed);
    const byDeadline = ['cheap', 'foreign', 'dear', 'open', 'closed'];
    assert.deepEqual(await visible({ sort: 'deadline' }), byDeadline);
    assert.deepEqual(await visible({ sort: 'deadline', limit: 2, offset: 2 }), ['dear', 'open']);
    const byPrice = ['dear', 'foreign', 'closed', 'cheap', 'open'];
    assert.deepEqual(await visible({ sort: 'price' }), byPrice);
    assert.deepEqual((await visible()).slice(0, 3), ['cheap', 'dear', 'open']);
  });

  it('moves a tender to the end as soon as it closes, without re-ranking', async () => {
    const { workspace, visible, passTime } = await setup(mixed);
    const ranking = await workspace.feed();
    passTime(hoursLater(9));
    assert.equal((await visible({ sort: 'deadline' }))[0], 'cheap');
    const atClosing = ranking.page({ ...everything, sort: 'deadline' }, hoursLater(21));
    assert.deepEqual(
      atClosing.entries.map((entry) => entry.tender.key.registryNumber),
      ['dear', 'open', 'closed', 'cheap', 'foreign'],
    );
  });

  it('filters by state, law and text and counts every match', async () => {
    const { workspace, visible } = await setup(mixed);
    assert.deepEqual(await visible({ state: 'ineligible', sort: 'price' }), ['foreign', 'closed']);
    assert.deepEqual(await visible({ state: 'ready' }), []);
    assert.deepEqual(await visible({ text: 'елочных' }), ['foreign']);
    assert.deepEqual(await visible({ law: '223-FZ' }), []);
    const feed = await workspace.feed();
    const page = feed.page({ ...everything, state: 'not_analyzed', limit: 1 }, start);
    assert.equal(page.entries.length, 1);
    assert.equal(page.total, 3);
  });

  it('sums up only what the company can take part in', async () => {
    const { workspace } = await setup(mixed);
    const stats = (await workspace.feed()).stats(start);
    assert.deepEqual(
      [stats.total, stats.relevant, stats.ineligible, stats.not_analyzed],
      [5, 3, 2, 3],
    );
    assert.equal(stats.relevantNmckKopecks, 10_000);
    assert.equal(stats.closingSoon, 1);
  });
});
