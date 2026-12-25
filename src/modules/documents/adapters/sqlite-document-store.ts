import type { DatabaseSync } from 'node:sqlite';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import { inTransaction } from '../../../platform/sqlite.ts';
import type {
  AttachmentStore,
  DocumentSummary,
  DocumentText,
  DocumentTextStore,
} from '../application/ports.ts';
import type { Pagination } from '../domain/extracted-text.ts';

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
    `
    ALTER TABLE documents ADD COLUMN pagination TEXT NOT NULL DEFAULT 'exact';
    ALTER TABLE documents ADD COLUMN unread_pages TEXT NOT NULL DEFAULT '[]';
    CREATE TABLE attachments (
      procurement_id TEXT NOT NULL,
      document_id TEXT NOT NULL REFERENCES documents (id),
      position INTEGER PRIMARY KEY,
      UNIQUE (procurement_id, document_id)
    ) STRICT;
    CREATE INDEX attachments_document ON attachments (document_id);
    `,
  ],
};

type SummaryRow = {
  readonly id: string;
  readonly name: string;
  readonly pagination: Pagination;
  readonly unread: string;
  readonly pages: number;
};

export class SqliteDocumentStore implements DocumentTextStore, AttachmentStore {
  private readonly database: DatabaseSync;

  constructor(database: DatabaseSync) {
    this.database = database;
  }

  async save(documents: readonly DocumentText[]): Promise<void> {
    const describe = this.database.prepare(
      `INSERT INTO documents (id, name, pagination, unread_pages) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name,
         pagination = excluded.pagination,
         unread_pages = excluded.unread_pages`,
    );
    const clear = this.database.prepare('DELETE FROM document_pages WHERE document_id = ?');
    const write = this.database.prepare(
      'INSERT INTO document_pages (document_id, page, text) VALUES (?, ?, ?)',
    );
    inTransaction(this.database, () => {
      for (const { documentId, name, pages, pagination, unreadPages } of documents) {
        describe.run(documentId, name, pagination, JSON.stringify(unreadPages));
        clear.run(documentId);
        pages.forEach((text, index) => write.run(documentId, index + 1, text.normalize('NFC')));
      }
    });
  }

  async load(documentIds: readonly string[]): Promise<readonly DocumentText[]> {
    const summaries = await this.describe(documentIds);
    const read = this.database.prepare(
      'SELECT text FROM document_pages WHERE document_id = ? ORDER BY page',
    );
    return documentIds.flatMap((documentId): DocumentText[] => {
      const summary = summaries.get(documentId);
      if (summary === undefined) {
        return [];
      }
      const { name, pagination, unreadPages } = summary;
      const rows = read.all(documentId) as { text: string }[];
      return [{ documentId, name, pages: rows.map((row) => row.text), pagination, unreadPages }];
    });
  }

  async describe(documentIds: readonly string[]): Promise<ReadonlyMap<string, DocumentSummary>> {
    const rows = this.database
      .prepare(
        `SELECT id, name, pagination, unread_pages AS unread,
           (SELECT COUNT(*) FROM document_pages WHERE document_id = documents.id) AS pages
         FROM documents WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(documentIds)) as SummaryRow[];
    return new Map(
      rows.map(({ id, name, pagination, unread, pages }) => [
        id,
        {
          documentId: id,
          name,
          pagination,
          pageCount: pages,
          unreadPages: JSON.parse(unread) as number[],
        },
      ]),
    );
  }

  async listAttachments(): Promise<ReadonlyMap<string, readonly string[]>> {
    const rows = this.database
      .prepare(
        'SELECT procurement_id AS procurement, document_id AS document FROM attachments ORDER BY position',
      )
      .all() as { procurement: string; document: string }[];
    const attached = new Map<string, string[]>();
    for (const { procurement, document } of rows) {
      attached.set(procurement, [...(attached.get(procurement) ?? []), document]);
    }
    return attached;
  }

  async attach(procurementId: string, documentId: string): Promise<void> {
    this.database
      .prepare('INSERT OR IGNORE INTO attachments (procurement_id, document_id) VALUES (?, ?)')
      .run(procurementId, documentId);
  }

  async detach(procurementId: string, documentId: string): Promise<void> {
    const isUnused = 'NOT EXISTS (SELECT 1 FROM attachments WHERE document_id = ?1)';
    inTransaction(this.database, () => {
      const { changes } = this.database
        .prepare('DELETE FROM attachments WHERE procurement_id = ? AND document_id = ?')
        .run(procurementId, documentId);
      if (Number(changes) === 0) {
        return;
      }
      this.database
        .prepare(`DELETE FROM document_pages WHERE document_id = ?1 AND ${isUnused}`)
        .run(documentId);
      this.database.prepare(`DELETE FROM documents WHERE id = ?1 AND ${isUnused}`).run(documentId);
    });
  }
}
