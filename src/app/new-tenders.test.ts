import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Okpd2Code, RegionCode } from '../kernel/classifiers.ts';
import type { Kopecks } from '../kernel/money.ts';
import type { Result } from '../kernel/result.ts';
import { err, ok } from '../kernel/result.ts';
import { FixtureTenderSource } from '../modules/ingestion/adapters/fixture-tender-source.ts';
import type { Tender, TenderKey } from '../modules/ingestion/index.ts';
import { ingestBatch, maxBatchSize } from '../modules/ingestion/index.ts';
import type {
  ChatGateway,
  GatewayError,
  JournalPositions,
  NewTenderQueries,
  ReceivedBatch,
} from '../modules/notifications/index.ts';
import { runNewTendersTick, telegramMessageLimit } from '../modules/notifications/index.ts';
import { updateProfile } from '../modules/profiles/index.ts';
import { createApplication } from './bootstrap.ts';
import { parseConfig } from './config.ts';
import { DocumentLibrary } from './document-library.ts';
import { KeywordCoverage } from './feed/keyword-coverage.ts';
import { TenderIndex } from './feed/tender-index.ts';
import { silentLogger } from './logger.ts';
import { openStorage } from './storage.ts';
import { Workspace } from './workspace.ts';

const today = new Date('2026-12-25T09:00:00Z');
const tomorrow = new Date('2026-12-26T09:00:00Z');
const chat = 42;

const directories: string[] = [];

const freshDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'new-tenders-'));
  directories.push(directory);
  return directory;
};

after(async () => {
  await Promise.all(
    directories.map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

const keyOf = (registryNumber: string, version: number): TenderKey => ({
  law: '44-FZ',
  registryNumber,
  version,
});

const tender = (number: string, overrides: Partial<Tender> = {}): Tender => ({
  key: keyOf(number, 1),
  title: `Закупка ${number}`,
  customer: { inn: '7700000000', name: 'Заказчик', regionCode: '77' as RegionCode },
  nmck: 100_000 as Kopecks,
  okpd2: ['26.20' as Okpd2Code],
  ktru: [],
  deliveryRegionCodes: [],
  publishedAt: today,
  applicationDeadline: new Date('2027-01-20T09:00:00Z'),
  applicationSecurity: undefined,
  contractSecurity: undefined,
  documents: [],
  sourceUrl: `https://example.test/${number}`,
  contentHash: 'first',
  ...overrides,
});

const unsuitable = { okpd2: ['41.20' as Okpd2Code] };

class RecordingGateway implements ChatGateway {
  readonly sent: { readonly chatId: number; readonly html: string }[] = [];
  readonly unreachable = new Set<number>();

  async receive(): Promise<Result<ReceivedBatch, GatewayError>> {
    return ok({ messages: [], nextOffset: undefined });
  }

  async send(chatId: number, html: string): Promise<Result<void, GatewayError>> {
    if (this.unreachable.has(chatId)) {
      return err({ kind: 'gateway.network', detail: 'down' });
    }
    this.sent.push({ chatId, html });
    return ok(undefined);
  }

  titles(): string[][] {
    return this.sent.map(({ html }) =>
      [...html.matchAll(/<b>\d+\. (.+)<\/b>/g)].map((match) => match[1] ?? ''),
    );
  }
}

const notify = (
  gateway: ChatGateway,
  queries: NewTenderQueries,
  positions: JournalPositions,
  chatIds: readonly number[],
) => runNewTendersTick({ gateway, queries, positions, logger: silentLogger, chatIds });

let batches = 0;

const launch = async (dataDir?: string) => {
  const now = () => today;
  const storage = openStorage(dataDir, now);
  const profile = await updateProfile(storage.profiles, {
    tenantId: 't',
    okpd2: ['26.20'],
    ktru: [],
    regions: ['77'],
    nmckMinKopecks: undefined,
    nmckMaxKopecks: undefined,
    keywords: ['ноутбук'],
    credentials: [],
  });
  assert.ok(profile.ok);
  let duringRanking = async (): Promise<void> => undefined;
  const workspace = new Workspace({
    tenantId: 't',
    index: new TenderIndex(storage.tenders),
    coverage: new KeywordCoverage(async ({ title }) => {
      await duringRanking();
      return title;
    }),
    library: await DocumentLibrary.open(storage.documents),
    profiles: storage.profiles,
    analyses: storage.analyses,
    logger: silentLogger,
    now,
  });
  const gateway = new RecordingGateway();
  return {
    gateway,
    store: async (...items: readonly Tender[]): Promise<void> => {
      batches += 1;
      const source = new FixtureTenderSource(`batch ${batches}`, items);
      const command = { law: '44-FZ' as const, batchSize: maxBatchSize };
      const result = await ingestBatch(source, storage.tenders, command);
      assert.ok(result.ok && result.value.exhausted);
    },
    pass: (...chatIds: readonly number[]) =>
      notify(gateway, workspace, storage.journalPositions, chatIds.length === 0 ? [chat] : chatIds),
    onceDuringRanking: (action: () => Promise<void>) => {
      duringRanking = async () => {
        duringRanking = async () => undefined;
        await action();
      };
    },
    close: storage.close,
  };
};

describe('messages about new tenders', () => {
  it('says nothing on the first run over a filled database', async () => {
    const { gateway, store, pass } = await launch();
    await store(tender('1'), tender('2'));
    assert.deepEqual(await pass(), { sent: 0, failed: 0 });
    assert.deepEqual(await pass(), { sent: 0, failed: 0 });
    assert.deepEqual(gateway.sent, []);
  });

  it('counts from the beginning when the first run finds an empty database', async () => {
    const { gateway, store, pass } = await launch();
    await pass();
    await store(tender('1'));
    await pass();
    assert.deepEqual(gateway.titles(), [['Закупка 1']]);
  });

  it('announces a new tender that fits the company once, with untrusted text escaped', async () => {
    const { gateway, store, pass } = await launch();
    await store(tender('1'));
    await pass();
    await store(tender('2', { title: 'Поставка <ноутбуков>' }));
    assert.deepEqual(await pass(), { sent: 1, failed: 0 });
    assert.deepEqual(await pass(), { sent: 0, failed: 0 });
    assert.deepEqual(gateway.titles(), [['Поставка &lt;ноутбуков&gt;']]);
    assert.match(gateway.sent[0]?.html ?? '', /^<b>Новые подходящие закупки: 1<\/b>/);
    assert.doesNotMatch(gateway.sent[0]?.html ?? '', /\/digest/);
  });

  it('leaves out a new tender that does not fit, even if it starts to fit later', async () => {
    const { gateway, store, pass } = await launch();
    await pass();
    await store(tender('1', unsuitable));
    assert.deepEqual(await pass(), { sent: 0, failed: 0 });
    await store(tender('1', { contentHash: 'changed' }), tender('2', unsuitable), tender('3'));
    await pass();
    assert.deepEqual(gateway.titles(), [['Закупка 3']]);
  });

  it('says nothing when a known tender is updated or published in a new version', async () => {
    const directory = await freshDirectory();
    const first = await launch(directory);
    await first.store(tender('1'));
    await first.pass();
    await first.store(tender('1', { contentHash: 'changed' }));
    await first.pass();
    await first.store(tender('1', { key: keyOf('1', 2) }), tender('1', { key: keyOf('1', 0) }));
    await first.pass();
    first.close();
    const second = await launch(directory);
    await second.store(tender('1', { key: keyOf('1', 3) }));
    await second.pass();
    second.close();
    assert.deepEqual([...first.gateway.sent, ...second.gateway.sent], []);
  });

  it('announces a tender once when it was changed before the first message about it', async () => {
    const { gateway, store, pass } = await launch();
    await pass();
    await store(tender('1'));
    await store(tender('1', { contentHash: 'changed', title: 'Исправленная закупка' }));
    await store(tender('1', { key: keyOf('1', 2), title: 'Новая редакция' }));
    await pass();
    await pass();
    assert.deepEqual(gateway.titles(), [['Новая редакция']]);
  });

  it('repeats a failed message on the next pass without duplicates', async () => {
    const { gateway, store, pass } = await launch();
    await pass();
    await store(tender('1'));
    gateway.unreachable.add(chat);
    assert.deepEqual(await pass(), { sent: 0, failed: 1 });
    assert.deepEqual(await pass(), { sent: 0, failed: 1 });
    await store(tender('2'));
    gateway.unreachable.clear();
    assert.deepEqual(await pass(), { sent: 1, failed: 0 });
    assert.deepEqual(await pass(), { sent: 0, failed: 0 });
    assert.deepEqual(gateway.titles(), [['Закупка 1', 'Закупка 2']]);
  });

  it('continues from the saved position after a restart', async () => {
    const directory = await freshDirectory();
    const first = await launch(directory);
    await first.store(tender('1'));
    await first.pass();
    await first.store(tender('2'));
    await first.pass();
    await first.store(tender('3'));
    first.gateway.unreachable.add(chat);
    await first.pass();
    first.close();
    const second = await launch(directory);
    await second.store(tender('4'));
    await second.pass();
    second.close();
    const third = await launch(directory);
    assert.deepEqual(await third.pass(), { sent: 0, failed: 0 });
    third.close();
    assert.deepEqual(first.gateway.titles(), [['Закупка 2']]);
    assert.deepEqual(second.gateway.titles(), [['Закупка 3', 'Закупка 4']]);
  });

  it('turns a flood into one message: the best tenders and the number of the others', async () => {
    const { gateway, store, pass } = await launch();
    await pass();
    const numbers = Array.from({ length: 1500 }, (_, index) => String(index + 1));
    await store(...numbers.slice(0, 900).map((number) => tender(number)));
    await store(...numbers.slice(900).map((number) => tender(number)));
    await store(tender('лучшая', { title: 'Ноутбуки' }), tender('чужая', unsuitable));
    assert.deepEqual(await pass(), { sent: 1, failed: 0 });
    assert.deepEqual(await pass(), { sent: 0, failed: 0 });
    const [message] = gateway.sent;
    const [titles] = gateway.titles();
    assert.equal(gateway.sent.length, 1);
    assert.ok(message && titles && message.html.length <= telegramMessageLimit);
    assert.equal(titles.length, 10);
    assert.equal(titles[0], 'Ноутбуки');
    assert.match(message.html, /^<b>Новые подходящие закупки: 1501<\/b>/);
    assert.match(message.html, /Ещё новых закупок: 1491\. Подборка: \/digest$/);
  });

  it('keeps a separate position for every chat', async () => {
    const { gateway, store, pass } = await launch();
    await pass(1, 2);
    await store(tender('1'));
    gateway.unreachable.add(1);
    assert.deepEqual(await pass(1, 2), { sent: 1, failed: 1 });
    gateway.unreachable.clear();
    assert.deepEqual(await pass(1, 2, 3), { sent: 1, failed: 0 });
    await store(tender('2'));
    await pass(1, 2, 3);
    assert.deepEqual(
      gateway.sent.map(({ chatId }) => chatId),
      [2, 1, 1, 2, 3],
    );
    assert.deepEqual(gateway.titles().slice(2), [['Закупка 2'], ['Закупка 2'], ['Закупка 2']]);
  });

  it('does not lose a tender that arrives while the ranking is being prepared', async () => {
    const { gateway, store, pass, onceDuringRanking } = await launch();
    await pass();
    await store(tender('1'));
    onceDuringRanking(() => store(tender('2')));
    await pass();
    await pass();
    assert.deepEqual(gateway.titles(), [['Закупка 1'], ['Закупка 2']]);
  });
});

describe('messages about new demo tenders', () => {
  const passOver = async (dataDir: string, moment: Date, demoTenders: number) => {
    const config = parseConfig({ DATA_DIR: dataDir, DEMO_TENDERS: String(demoTenders) });
    assert.ok(config.ok);
    const app = await createApplication(config.value, () => moment, silentLogger);
    const gateway = new RecordingGateway();
    await notify(gateway, app.workspace, app.journalPositions, [chat]);
    const position = await app.journalPositions.find(String(chat));
    await app.close();
    return { sent: gateway.sent.length, position: position ?? 0 };
  };

  it('ignores the daily refresh of dates and notices only added tenders', async () => {
    const directory = await freshDirectory();
    const firstRun = await passOver(directory, today, 10);
    const refreshed = await passOver(directory, tomorrow, 10);
    const extended = await passOver(directory, tomorrow, 40);
    assert.deepEqual([firstRun.sent, refreshed.sent, extended.sent], [0, 0, 1]);
    assert.deepEqual([firstRun.position, refreshed.position, extended.position], [12, 24, 54]);
  });
});
