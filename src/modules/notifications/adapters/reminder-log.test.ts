import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import type { ReminderLog } from '../application/ports.ts';
import { MemoryReminderLog } from './memory-reminder-log.ts';
import { reminderSchema, SqliteReminderLog } from './sqlite-reminder-log.ts';

let clock = new Date('2026-12-25T09:00:00Z');
const now = () => clock;
const sqliteLog = () =>
  new SqliteReminderLog(openDatabase(inMemoryDatabase, [reminderSchema]), now);

const implementations: Readonly<Record<string, () => ReminderLog>> = {
  memory: () => new MemoryReminderLog(),
  sqlite: sqliteLog,
};

for (const [name, create] of Object.entries(implementations)) {
  describe(`${name} reminder log`, () => {
    it('remembers keys per recipient and tolerates repeats', async () => {
      const log = create();
      await log.markSent('1', ['a', 'b']);
      await log.markSent('1', ['b', 'c']);
      assert.deepEqual([...(await log.sentKeys('1'))].sort(), ['a', 'b', 'c']);
      assert.equal((await log.sentKeys('2')).size, 0);
    });
  });
}

describe('sqlite reminder log retention', () => {
  it('forgets keys only when their deadlines are long gone', async () => {
    const log = sqliteLog();
    await log.markSent('1', ['old']);
    clock = new Date('2027-12-25T09:00:00Z');
    await log.markSent('1', ['recent']);
    assert.deepEqual([...(await log.sentKeys('1'))].sort(), ['old', 'recent']);
    clock = new Date('2028-12-25T09:00:00Z');
    await log.markSent('1', ['new']);
    assert.deepEqual([...(await log.sentKeys('1'))].sort(), ['new', 'recent']);
  });
});
