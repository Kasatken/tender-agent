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
    });
    assert.ok(config.ok);
    assert.deepEqual([...(config.value.telegram?.allowedChatIds ?? [])], [42, -100500]);
    assert.deepEqual(config.value.reminderOffsetsHours, [24, 3]);
  });

  it('collects every error instead of failing on the first one', () => {
    const config = parseConfig({
      PORT: 'http',
      TELEGRAM_BOT_TOKEN: 'oops',
      TELEGRAM_ALLOWED_CHAT_IDS: 'me',
      REMINDER_OFFSETS_HOURS: '0',
    });
    assert.equal(config.ok ? 0 : config.error.length, 4);
  });
});
