import type { DatabaseSync } from 'node:sqlite';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import { inTransaction } from '../../../platform/sqlite.ts';
import type { ReminderLog } from '../application/ports.ts';

export const reminderSchema: SchemaMigrations = {
  component: 'reminders',
  steps: [
    `
    CREATE TABLE sent_reminders (
      recipient_id TEXT NOT NULL,
      key TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      PRIMARY KEY (recipient_id, key)
    ) STRICT, WITHOUT ROWID;
    `,
  ],
};

const keepForMs = 400 * 24 * 3_600_000;

export class SqliteReminderLog implements ReminderLog {
  private readonly database: DatabaseSync;
  private readonly now: () => Date;

  constructor(database: DatabaseSync, now: () => Date) {
    this.database = database;
    this.now = now;
  }

  async sentKeys(recipientId: string): Promise<ReadonlySet<string>> {
    const rows = this.database
      .prepare('SELECT key FROM sent_reminders WHERE recipient_id = ?')
      .all(recipientId) as { key: string }[];
    return new Set(rows.map((row) => row.key));
  }

  async markSent(recipientId: string, keys: readonly string[]): Promise<void> {
    const sentAt = this.now().getTime();
    const mark = this.database.prepare(
      'INSERT OR IGNORE INTO sent_reminders (recipient_id, key, sent_at) VALUES (?, ?, ?)',
    );
    const forget = this.database.prepare('DELETE FROM sent_reminders WHERE sent_at < ?');
    inTransaction(this.database, () => {
      forget.run(sentAt - keepForMs);
      for (const key of keys) {
        mark.run(recipientId, key, sentAt);
      }
    });
  }
}
