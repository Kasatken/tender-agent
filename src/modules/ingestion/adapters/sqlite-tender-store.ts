import type { DatabaseSync } from 'node:sqlite';
import type { SchemaMigrations } from '../../../platform/sqlite.ts';
import { inTransaction } from '../../../platform/sqlite.ts';
import type {
  BatchCommit,
  CatalogChanges,
  InsertedVersion,
  SourceCursor,
  TenderCatalog,
  TenderChange,
  TenderStore,
} from '../application/ports.ts';
import type { ProcurementLaw, Tender, TenderKey } from '../domain/tender.ts';
import { procurementId, tenderKeyId } from '../domain/tender.ts';

export const ingestionSchema: SchemaMigrations = {
  component: 'ingestion',
  steps: [
    `
    CREATE TABLE tender_versions (
      id TEXT PRIMARY KEY,
      procurement_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      content_hash TEXT NOT NULL,
      is_current INTEGER NOT NULL,
      tender TEXT NOT NULL
    ) STRICT;
    CREATE UNIQUE INDEX tender_versions_current
      ON tender_versions (procurement_id) WHERE is_current = 1;
    CREATE TABLE tender_events (
      revision INTEGER PRIMARY KEY AUTOINCREMENT,
      version_id TEXT NOT NULL REFERENCES tender_versions (id),
      write TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      stored_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE ingestion_cursors (
      source TEXT NOT NULL,
      law TEXT NOT NULL,
      position TEXT NOT NULL,
      PRIMARY KEY (source, law)
    ) STRICT, WITHOUT ROWID;
    `,
    'CREATE INDEX tender_versions_history ON tender_versions (procurement_id, version)',
  ],
};

type StoredTender = Omit<Tender, 'publishedAt' | 'applicationDeadline'> & {
  readonly publishedAt: string;
  readonly applicationDeadline?: string;
};

const decodeTender = (json: string): Tender => {
  const stored = JSON.parse(json) as StoredTender;
  const { inn, name, regionCode } = stored.customer;
  return {
    ...stored,
    customer: { inn, name, regionCode },
    nmck: stored.nmck,
    applicationSecurity: stored.applicationSecurity,
    contractSecurity: stored.contractSecurity,
    publishedAt: new Date(stored.publishedAt),
    applicationDeadline:
      stored.applicationDeadline === undefined ? undefined : new Date(stored.applicationDeadline),
  };
};

export class SqliteTenderStore implements TenderStore, TenderCatalog {
  private readonly database: DatabaseSync;
  private readonly now: () => Date;

  constructor(database: DatabaseSync, now: () => Date) {
    this.database = database;
    this.now = now;
  }

  async loadCursor(sourceName: string, law: ProcurementLaw): Promise<SourceCursor | undefined> {
    const row = this.database
      .prepare('SELECT position FROM ingestion_cursors WHERE source = ? AND law = ?')
      .get(sourceName, law) as SourceCursor | undefined;
    return row === undefined ? undefined : { position: row.position };
  }

  async findVersionHashes(keys: readonly TenderKey[]): Promise<ReadonlyMap<string, string>> {
    const rows = this.database
      .prepare(
        `SELECT id, content_hash AS hash FROM tender_versions
         WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(keys.map(tenderKeyId))) as { id: string; hash: string }[];
    return new Map(rows.map((row) => [row.id, row.hash]));
  }

  async findCurrentVersions(
    procurementIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const rows = this.database
      .prepare(
        `SELECT procurement_id AS id, version FROM tender_versions
         WHERE is_current = 1 AND procurement_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(procurementIds)) as { id: string; version: number }[];
    return new Map(rows.map((row) => [row.id, row.version]));
  }

  async commitBatch(commit: BatchCommit): Promise<void> {
    inTransaction(this.database, () => {
      this.writeVersions(commit.changes);
      this.appendEvents(commit);
      this.database
        .prepare(
          'INSERT OR REPLACE INTO ingestion_cursors (source, law, position) VALUES (?, ?, ?)',
        )
        .run(commit.sourceName, commit.law, commit.cursor.position);
    });
  }

  private writeVersions(changes: readonly TenderChange[]): void {
    const retire = this.database.prepare(
      'UPDATE tender_versions SET is_current = 0 WHERE procurement_id = ? AND is_current = 1',
    );
    const write = this.database.prepare(
      `INSERT INTO tender_versions (id, procurement_id, version, content_hash, is_current, tender)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         content_hash = excluded.content_hash,
         is_current = excluded.is_current,
         tender = excluded.tender`,
    );
    for (const { tender, promoteToCurrent } of changes) {
      const procurement = procurementId(tender.key);
      if (promoteToCurrent) {
        retire.run(procurement);
      }
      write.run(
        tenderKeyId(tender.key),
        procurement,
        tender.key.version,
        tender.contentHash,
        promoteToCurrent ? 1 : 0,
        JSON.stringify(tender),
      );
    }
  }

  private appendEvents(commit: BatchCommit): void {
    const storedAt = this.now().getTime();
    const append = this.database.prepare(
      `INSERT INTO tender_events (version_id, write, idempotency_key, stored_at)
       VALUES (?, ?, ?, ?)`,
    );
    for (const event of commit.events) {
      append.run(tenderKeyId(event.key), event.write, event.idempotencyKey, storedAt);
    }
  }

  async changesSince(revision: number, maxEvents: number): Promise<CatalogChanges> {
    const window = this.database
      .prepare(
        `SELECT MAX(revision) AS last FROM
         (SELECT revision FROM tender_events WHERE revision > ? ORDER BY revision LIMIT ?)`,
      )
      .get(revision, maxEvents) as { last: number | null };
    if (window.last === null) {
      return { tenders: [], inserted: [], revision };
    }
    const rows = this.database
      .prepare(
        `SELECT tender FROM tender_versions WHERE is_current = 1 AND id IN
         (SELECT version_id FROM tender_events WHERE revision > ? AND revision <= ?)`,
      )
      .all(revision, window.last) as { tender: string }[];
    return {
      tenders: rows.map((row) => decodeTender(row.tender)),
      inserted: this.insertedBetween(revision, window.last),
      revision: window.last,
    };
  }

  private insertedBetween(revision: number, last: number): readonly InsertedVersion[] {
    const rows = this.database
      .prepare(
        `SELECT version.procurement_id AS id, event.revision AS revision
         FROM tender_events AS event
         JOIN tender_versions AS version ON version.id = event.version_id
         WHERE event.revision > ? AND event.revision <= ? AND event.write = 'insert'
         ORDER BY event.revision`,
      )
      .all(revision, last) as { id: string; revision: number }[];
    return rows.map((row) => ({ procurementId: row.id, revision: row.revision }));
  }

  async listVersions(id: string): Promise<readonly Tender[]> {
    const rows = this.database
      .prepare('SELECT tender FROM tender_versions WHERE procurement_id = ? ORDER BY version')
      .all(id) as { tender: string }[];
    return rows.map((row) => decodeTender(row.tender));
  }

  async findCurrent(id: string): Promise<Tender | undefined> {
    const row = this.database
      .prepare('SELECT tender FROM tender_versions WHERE procurement_id = ? AND is_current = 1')
      .get(id) as { tender: string } | undefined;
    return row === undefined ? undefined : decodeTender(row.tender);
  }
}
