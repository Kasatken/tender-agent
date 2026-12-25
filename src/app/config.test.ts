import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseConfig } from './config.ts';

describe('config', () => {
  it('has safe defaults: loopback host, demo tenant, no bot', () => {
    const config = parseConfig({});
    assert.ok(config.ok);
    assert.equal(config.value.host, '127.0.0.1');
    assert.equal(config.value.port, 8080);
    assert.equal(config.value.telegram, undefined);
    assert.deepEqual(config.value.reminderOffsetsHours, [72, 24, 3]);
    assert.equal(config.value.newTendersEnabled, true);
    assert.equal(config.value.newTendersIntervalMs, 15 * 60_000);
    assert.equal(config.value.ingestIntervalMs, 30 * 60_000);
    assert.equal(config.value.demoTenders, 10);
  });

  it('refuses to leave the loopback interface without an explicit opt-in', () => {
    assert.equal(parseConfig({ HOST: '0.0.0.0' }).ok, false);
    assert.equal(parseConfig({ HOST: '0.0.0.0', ALLOW_NETWORK_ACCESS: 'true' }).ok, true);
    assert.equal(parseConfig({ HOST: 'localhost' }).ok, true);
  });

  it('parses the bot settings', () => {
    const config = parseConfig({
      TELEGRAM_BOT_TOKEN: '123456:ABCdefGhIJKlmnoPQRstuVWxyz_12345',
      TELEGRAM_ALLOWED_CHAT_IDS: '42, -100500',
      REMINDER_OFFSETS_HOURS: '3,24,24',
      NEW_TENDERS_ENABLED: 'false',
      NEW_TENDERS_INTERVAL_MINUTES: '60',
    });
    assert.ok(config.ok);
    assert.equal(config.value.newTendersEnabled, false);
    assert.equal(config.value.newTendersIntervalMs, 60 * 60_000);
    assert.deepEqual([...(config.value.telegram?.allowedChatIds ?? [])], [42, -100500]);
    assert.deepEqual(config.value.reminderOffsetsHours, [24, 3]);
  });

  it('collects every error instead of failing on the first one', () => {
    const config = parseConfig({
      PORT: 'http',
      TELEGRAM_BOT_TOKEN: 'oops',
      TELEGRAM_ALLOWED_CHAT_IDS: 'me',
      REMINDER_OFFSETS_HOURS: '0',
      NEW_TENDERS_ENABLED: 'off',
      NEW_TENDERS_INTERVAL_MINUTES: '0',
      INGEST_INTERVAL_MINUTES: '0',
      DEMO_TENDERS: '9',
    });
    assert.equal(config.ok ? 0 : config.error.length, 8);
  });

  it('leaves the model off until a key is set and checks the OpenRouter settings', () => {
    const off = parseConfig({});
    assert.ok(off.ok);
    assert.equal(off.value.openRouter, undefined);

    const key = 'sk-or-v1-0123456789abcdef0123456789abcdef';
    const on = parseConfig({
      OPENROUTER_API_KEY: key,
      OPENROUTER_MODEL: 'anthropic/claude-sonnet-4.5',
    });
    assert.ok(on.ok);
    assert.equal(on.value.openRouter?.baseUrl, 'https://openrouter.ai/api/v1');
    assert.equal(on.value.openRouter?.maxCostPerTenderMicros, 100_000);
    assert.equal(on.value.openRouter?.maxCostTotalMicros, 2_000_000);
    assert.equal(on.value.openRouter?.zeroDataRetention, false);

    assert.equal(parseConfig({ OPENROUTER_API_KEY: key }).ok, false);
    assert.equal(parseConfig({ OPENROUTER_API_KEY: 'hello', OPENROUTER_MODEL: 'a/b' }).ok, false);
    const insecure = { OPENROUTER_API_KEY: key, OPENROUTER_MODEL: 'a/b' };
    assert.equal(
      parseConfig({ ...insecure, OPENROUTER_BASE_URL: 'http://evil.test/v1' }).ok,
      false,
    );
    assert.equal(parseConfig({ ...insecure, OPENROUTER_MAX_COST_TOTAL_USD: '-1' }).ok, false);
    assert.equal(
      parseConfig({ ...insecure, OPENROUTER_BASE_URL: 'http://127.0.0.1:9/v1' }).ok,
      true,
    );
  });

  it('never echoes the OpenRouter key in its errors', () => {
    const key = 'sk-or-v1-0123456789abcdef0123456789abcdef';
    const result = parseConfig({ OPENROUTER_API_KEY: key });
    assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes(key));
  });
});
