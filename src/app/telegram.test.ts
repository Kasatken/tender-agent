import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { describe, it } from 'node:test';
import { createApplication } from './bootstrap.ts';
import { parseConfig } from './config.ts';
import { silentLogger } from './logger.ts';
import { startTelegram } from './telegram.ts';

const untilAborted = (signal: AbortSignal | null | undefined): Promise<Response> =>
  new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });

const messagesOfFirstPass = async (
  test: TestContext,
  env: Readonly<Record<string, string>>,
): Promise<readonly string[]> => {
  const messages: string[] = [];
  test.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/getUpdates')) {
      return untilAborted(init.signal);
    }
    messages.push(JSON.parse(String(init.body)).text);
    return Response.json({ ok: true, result: {} });
  });
  const config = parseConfig({
    TELEGRAM_BOT_TOKEN: '123456:ABCdefGhIJKlmnoPQRstuVWxyz_12345',
    TELEGRAM_ALLOWED_CHAT_IDS: '42',
    ...env,
  });
  assert.ok(config.ok);
  const app = await createApplication(config.value, () => new Date(), silentLogger);
  await app.journalPositions.save('42', 0);
  const shutdown = new AbortController();
  const { signal } = shutdown;
  const background = startTelegram(config.value, { ...app, logger: silentLogger, signal });
  shutdown.abort();
  await Promise.all(background);
  await app.close();
  return messages;
};

const isAboutNewTenders = (text: string): boolean => text.includes('Новые подходящие закупки');

describe('telegram background tasks', () => {
  it('sends new tenders next to reminders', async (test) => {
    const messages = await messagesOfFirstPass(test, {});
    assert.equal(messages.filter(isAboutNewTenders).length, 1);
    assert.ok(messages.some((text) => text.includes('⏰')));
  });

  it('keeps reminders when messages about new tenders are switched off', async (test) => {
    const messages = await messagesOfFirstPass(test, { NEW_TENDERS_ENABLED: 'false' });
    assert.equal(messages.filter(isAboutNewTenders).length, 0);
    assert.ok(messages.some((text) => text.includes('⏰')));
  });
});
