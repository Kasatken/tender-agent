import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { Logger } from '../../../kernel/runtime.ts';
import type { BotSettings } from '../application/bot.ts';
import { parseCommand, replyTo, runPolling } from '../application/bot.ts';
import type { BotQueries, ChatGateway, GatewayError, ReceivedBatch } from '../application/ports.ts';
import { runReminderTick } from '../application/reminder-job.ts';
import { MemoryReminderLog } from './memory-reminder-log.ts';
import { TelegramGateway } from './telegram-gateway.ts';

const now = new Date('2026-11-14T09:00:00Z');

const digestEntry = {
  title: 'Поставка ноутбуков',
  nmck: undefined,
  deadline: undefined,
  score: 0.8,
  reasons: ['ОКПД2 26.20'],
  url: 'https://example.test/1',
};

const queries: BotQueries = {
  digest: async () => ({ entries: [digestEntry], total: 1 }),
  upcomingDeadlines: async () => [
    {
      procurementId: '44-FZ:1',
      title: 'Поставка <ноутбуков>',
      deadline: new Date('2026-11-15T06:00:00Z'),
    },
    { procurementId: '44-FZ:2', title: 'Прошедшая', deadline: new Date('2026-11-13T06:00:00Z') },
  ],
};

const settings: BotSettings = {
  allowedChatIds: new Set([42]),
  webUrl: 'http://localhost:8080',
  deadlineListSize: 5,
  digestSize: 3,
};

const silent: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };

const message = (text: string, chatId = 42) => ({ updateId: 1, chatId, text });

class ScriptedGateway implements ChatGateway {
  readonly sent: { chatId: number; html: string }[] = [];
  readonly offsets: (number | undefined)[] = [];
  private readonly script: Result<ReceivedBatch, GatewayError>[];
  private readonly onEmpty: () => void;
  failSends = false;
  failAfter = Number.POSITIVE_INFINITY;

  constructor(
    script: Result<ReceivedBatch, GatewayError>[],
    onEmpty: () => void = () => undefined,
  ) {
    this.script = script;
    this.onEmpty = onEmpty;
  }

  async receive(offset: number | undefined): Promise<Result<ReceivedBatch, GatewayError>> {
    this.offsets.push(offset);
    const next = this.script.shift();
    if (next === undefined) {
      this.onEmpty();
      return ok({ messages: [], nextOffset: undefined });
    }
    return next;
  }

  async send(chatId: number, html: string): Promise<Result<void, GatewayError>> {
    if (this.failSends || this.sent.length >= this.failAfter) {
      return err({ kind: 'gateway.network', detail: 'down' });
    }
    this.sent.push({ chatId, html });
    return ok(undefined);
  }
}

describe('bot commands', () => {
  it('parses commands addressed to the bot by name', () => {
    assert.deepEqual(parseCommand('/digest@TenderBot  сегодня '), {
      name: 'digest',
      args: 'сегодня',
    });
    assert.equal(parseCommand('привет'), undefined);
  });

  it('answers allowed chats and escapes untrusted titles', async () => {
    const [digest] = await replyTo(message('/digest'), queries, settings, now);
    assert.match(digest ?? '', /Подходящие закупки: 1/);
    const [deadlines] = await replyTo(message('/deadlines'), queries, settings, now);
    assert.match(deadlines ?? '', /&lt;ноутбуков&gt;/);
    assert.doesNotMatch(deadlines ?? '', /Прошедшая/);
    assert.match(deadlines ?? '', /осталось 21 ч/);
  });

  it('answers a broad profile with one short digest instead of a flood', async () => {
    const broad: BotQueries = {
      ...queries,
      digest: async (maxEntries) => ({
        entries: Array.from({ length: maxEntries }, () => digestEntry),
        total: 1082,
      }),
    };
    const replies = await replyTo(message('/digest'), broad, settings, now);
    assert.equal(replies.length, 1);
    assert.match(replies[0] ?? '', /Подходящие закупки: 1082/);
    assert.equal(replies[0]?.match(/Карточка закупки/g)?.length, 3);
    assert.match(replies[0] ?? '', /3 из 1082/);
  });

  it('tells a stranger only its chat id and ignores everything else', async () => {
    const [start] = await replyTo(message('/start', 7), queries, settings, now);
    assert.match(start ?? '', /<code>7<\/code>/);
    assert.deepEqual(await replyTo(message('/digest', 7), queries, settings, now), []);
  });
});

describe('polling loop', () => {
  it('advances the offset, backs off on errors and stops when aborted', async () => {
    const controller = new AbortController();
    const delays: number[] = [];
    const gateway = new ScriptedGateway(
      [
        err({ kind: 'gateway.rate_limited', retryAfterSeconds: 3 }),
        ok({ messages: [message('/help')], nextOffset: 11 }),
      ],
      () => controller.abort(),
    );
    await runPolling(
      {
        gateway,
        queries,
        settings,
        logger: silent,
        now: () => now,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      controller.signal,
    );
    assert.deepEqual(delays, [3000]);
    assert.deepEqual(gateway.offsets, [undefined, undefined, 11]);
    assert.equal(gateway.sent.length, 1);
  });

  it('stops for good on a revoked token', async () => {
    const gateway = new ScriptedGateway([err({ kind: 'gateway.unauthorized' })]);
    await runPolling(
      { gateway, queries, settings, logger: silent, now: () => now, sleep: async () => undefined },
      new AbortController().signal,
    );
    assert.equal(gateway.offsets.length, 1);
  });
});

describe('reminder job', () => {
  it('sends each reminder once and retries after a failed send', async () => {
    const gateway = new ScriptedGateway([]);
    const log = new MemoryReminderLog();
    const deps = {
      gateway,
      queries,
      log,
      logger: silent,
      chatIds: [42],
      offsetsHours: [72, 24, 3],
    };
    gateway.failSends = true;
    assert.deepEqual(await runReminderTick(deps, now), { sent: 0, failed: 1 });
    gateway.failSends = false;
    assert.deepEqual(await runReminderTick(deps, now), { sent: 1, failed: 0 });
    assert.deepEqual(await runReminderTick(deps, now), { sent: 0, failed: 0 });
    assert.match(gateway.sent[0]?.html ?? '', /меньше 24 ч/);
  });

  it('groups many deadlines into a few messages and never repeats a delivered one', async () => {
    const targets = Array.from({ length: 60 }, (_, index) => ({
      procurementId: `44-FZ:${index}`,
      title: `Закупка ${index} ${'и'.repeat(100)}`,
      deadline: new Date(now.getTime() + (index < 50 ? 20 : 2) * 3_600_000),
    }));
    const gateway = new ScriptedGateway([]);
    const deps = {
      gateway,
      queries: { ...queries, upcomingDeadlines: async () => targets },
      log: new MemoryReminderLog(),
      logger: silent,
      chatIds: [42],
      offsetsHours: [72, 24, 3],
    };
    gateway.failAfter = 2;
    const interrupted = await runReminderTick(deps, now);
    assert.ok(interrupted.sent > 0 && interrupted.failed > 0);
    gateway.failAfter = Number.POSITIVE_INFINITY;
    const resumed = await runReminderTick(deps, now);
    assert.equal(interrupted.sent + resumed.sent, 60);
    assert.ok(gateway.sent.length <= 5);
    assert.ok(gateway.sent.every(({ html }) => html.length <= 4096));
    assert.match(gateway.sent[0]?.html ?? '', /меньше 3 ч/);
    const everything = gateway.sent.map(({ html }) => html).join('\n');
    for (const { title } of targets) {
      assert.equal(everything.split(title).length, 2, title);
    }
  });
});

describe('telegram gateway', () => {
  const respond = (status: number, body: unknown) => async (): Promise<Response> =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('maps updates and computes the next offset', async () => {
    const gateway = new TelegramGateway('123:secret', {
      fetch: respond(200, {
        ok: true,
        result: [
          { update_id: 5, message: { chat: { id: 42 }, text: '/help' } },
          { update_id: 6, edited_message: {} },
        ],
      }),
    });
    const result = await gateway.receive(undefined, new AbortController().signal);
    assert.deepEqual(
      result,
      ok({ messages: [{ updateId: 5, chatId: 42, text: '/help' }], nextOffset: 7 }),
    );
  });

  it('maps rate limits, revoked tokens and never leaks the token', async () => {
    const limited = new TelegramGateway('t', {
      fetch: respond(429, { ok: false, parameters: { retry_after: 9 } }),
    });
    assert.deepEqual(
      await limited.send(1, 'x'),
      err({ kind: 'gateway.rate_limited', retryAfterSeconds: 9 }),
    );
    const revoked = new TelegramGateway('t', { fetch: respond(401, { ok: false }) });
    assert.deepEqual(await revoked.send(1, 'x'), err({ kind: 'gateway.unauthorized' }));
    const failing = new TelegramGateway('123:secret', {
      fetch: async (url) => {
        throw new Error(`connect failed ${url}`);
      },
    });
    const result = await failing.send(1, 'x');
    assert.ok(!result.ok && result.error.kind === 'gateway.network');
    assert.doesNotMatch(result.error.detail, /secret/);
  });
});
