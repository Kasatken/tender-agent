import type { DatabaseSync } from 'node:sqlite';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import type { JournalPositions } from '../application/ports.ts';

export const journalPositionSchema: SchemaMigrations = {
  component: 'journal_positions',
  steps: [
    `
    CREATE TABLE journal_positions (
      recipient_id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL
    ) STRICT, WITHOUT ROWID;
    `,
  ],
};

export class SqliteJournalPositions implements JournalPositions {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  async find(recipientId: string): Promise<number | undefined> {
    const row = this.database
      .prepare('SELECT revision FROM journal_positions WHERE recipient_id = ?')
      .get(recipientId) as { revision: number } | undefined;
    return row?.revision;
  }

  async save(recipientId: string, revision: number): Promise<void> {
    this.database
      .prepare('INSERT OR REPLACE INTO journal_positions (recipient_id, revision) VALUES (?, ?)')
      .run(recipientId, revision);
  }
}
