import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Kopecks } from '../../../kernel/money.ts';
import type { DigestEntry } from './digest.ts';
import { buildDigest, formatMoscowTime, renderEntry } from './digest.ts';
import { planReminders, reminderKey } from './reminders.ts';

const deadline = new Date('2026-11-10T09:00:00Z');
const target = { procurementId: '44-FZ:1', title: 'Поставка', deadline };
const offsets = [72, 24, 3];

describe('deadline reminders', () => {
  it('sends nothing before the widest window opens', () => {
    const plan = planReminders(
      'chat-1',
      [target],
      offsets,
      new Set(),
      new Date('2026-11-07T08:00:00Z'),
    );
    assert.deepEqual(plan, { send: [], superseded: [] });
  });

  it('sends the reminder for the window that just opened', () => {
    const plan = planReminders(
      'chat-1',
      [target],
      offsets,
      new Set(),
      new Date('2026-11-07T10:00:00Z'),
    );
    assert.deepEqual(
      plan.send.map((reminder) => reminder.idempotencyKey),
      ['reminder:chat-1:44-FZ:1:2026-11-10T09:00:00.000Z:72h'],
    );
  });

  it('after downtime sends only the closest reminder and supersedes older ones', () => {
    const plan = planReminders(
      'chat-1',
      [target],
      offsets,
      new Set(),
      new Date('2026-11-10T07:00:00Z'),
    );
    assert.deepEqual(
      plan.send.map((reminder) => reminder.offsetHours),
      [3],
    );
    assert.deepEqual(plan.superseded, [
      reminderKey('chat-1', target, 24),
      reminderKey('chat-1', target, 72),
    ]);
  });

  it('is idempotent and silent after the deadline', () => {
    const sent = new Set([reminderKey('chat-1', target, 72)]);
    const again = planReminders(
      'chat-1',
      [target],
      offsets,
      sent,
      new Date('2026-11-07T10:00:00Z'),
    );
    assert.deepEqual(again.send, []);
    const late = planReminders(
      'chat-1',
      [target],
      offsets,
      new Set(),
      new Date('2026-11-10T09:00:00Z'),
    );
    assert.deepEqual(late.send, []);
  });

  it('reminds again when the customer moves the deadline', () => {
    const sent = new Set(offsets.map((offset) => reminderKey('chat-1', target, offset)));
    const extended = { ...target, deadline: new Date('2026-11-20T09:00:00Z') };
    const plan = planReminders(
      'chat-1',
      [extended],
      offsets,
      sent,
      new Date('2026-11-17T10:00:00Z'),
    );
    assert.deepEqual(
      plan.send.map((reminder) => reminder.offsetHours),
      [72],
    );
  });
});

const entry = (title: string, score: number): DigestEntry => ({
  title,
  nmck: 1_500_000_00 as Kopecks,
  deadline,
  score,
  reasons: ['ОКПД2 26.20', 'ключевое слово «ноутбук»'],
  url: 'https://zakupki.gov.ru/epz/order?a=1&b=2',
});

describe('digest', () => {
  it('formats Moscow time explicitly', () => {
    assert.equal(formatMoscowTime(deadline), '10.11.2026 12:00 МСК');
  });

  it('escapes untrusted text for Telegram HTML', () => {
    const rendered = renderEntry(entry('Закупка <script> & "кавычки"', 0.5), 1);
    assert.ok(rendered.includes('Закупка &lt;script&gt; &amp; &quot;кавычки&quot;'));
    assert.ok(rendered.includes('href="https://zakupki.gov.ru/epz/order?a=1&amp;b=2"'));
    assert.ok(rendered.includes('НМЦК: 1 500 000,00 ₽'));
  });

  it('ranks by score and splits into messages within the limit', () => {
    const entries = Array.from({ length: 30 }, (_, index) => entry(`Закупка ${index}`, index / 30));
    const messages = buildDigest(entries, 1000);
    assert.ok(messages.length > 1);
    for (const message of messages) {
      assert.ok(message.length <= 1000);
    }
    assert.ok(messages[0]?.includes('<b>1. Закупка 29</b>'));
    assert.equal(messages.join('').match(/Карточка закупки/g)?.length, 30);
  });

  it('produces no messages for an empty digest', () => {
    assert.deepEqual(buildDigest([]), []);
  });
});
