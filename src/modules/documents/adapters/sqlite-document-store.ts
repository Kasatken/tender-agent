import type { DatabaseSync } from 'node:sqlite';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import { inTransaction } from '../../../platform/sqlite.ts';
import type { DocumentText, DocumentTextStore } from '../application/ports.ts';

export const documentSchema: SchemaMigrations = {
  component: 'documents',
  steps: [
    `
    CREATE TABLE documents (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE document_pages (
      document_id TEXT NOT NULL REFERENCES documents (id),
      page INTEGER NOT NULL,
      text TEXT NOT NULL,
      PRIMARY KEY (document_id, page)
    ) STRICT;
    `,
  ],
};

export class SqliteDocumentStore implements DocumentTextStore {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  async save(documents: readonly DocumentText[]): Promise<void> {
    const rename = this.database.prepare(
      `INSERT INTO documents (id, name) VALUES (?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
    );
    const clear = this.database.prepare('DELETE FROM document_pages WHERE document_id = ?');
    const write = this.database.prepare(
      'INSERT INTO document_pages (document_id, page, text) VALUES (?, ?, ?)',
    );
    inTransaction(this.database, () => {
      for (const { documentId, name, pages } of documents) {
        rename.run(documentId, name);
        clear.run(documentId);
        pages.forEach((text, index) => write.run(documentId, index + 1, text.normalize('NFC')));
      }
    });
  }

  async load(documentIds: readonly string[]): Promise<readonly DocumentText[]> {
    const names = await this.names(documentIds);
    const read = this.database.prepare(
      'SELECT text FROM document_pages WHERE document_id = ? ORDER BY page',
    );
    return documentIds.flatMap((documentId): DocumentText[] => {
      const name = names.get(documentId);
      if (name === undefined) {
        return [];
      }
      const rows = read.all(documentId) as { text: string }[];
      return [{ documentId, name, pages: rows.map((row) => row.text) }];
    });
  }

  async names(documentIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const rows = this.database
      .prepare('SELECT id, name FROM documents WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(documentIds)) as { id: string; name: string }[];
    return new Map(rows.map((row) => [row.id, row.name]));
  }
}
