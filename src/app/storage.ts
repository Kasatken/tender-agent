import { join } from 'node:path';
import {
  analysisSchema,
  SqliteAnalysisRepository,
} from '../modules/analysis/adapters/sqlite-analysis-repository.ts';
import type { SpendLimit } from '../modules/analysis/adapters/sqlite-spend-ledger.ts';
import {
  spendSchema,
  SqliteSpendLedger,
} from '../modules/analysis/adapters/sqlite-spend-ledger.ts';
import type { AnalysisRepository, SpendLedger } from '../modules/analysis/index.ts';
import {
  documentSchema,
  SqliteDocumentStore,
} from '../modules/documents/adapters/sqlite-document-store.ts';
import type { AttachmentStore, DocumentTextStore } from '../modules/documents/index.ts';
import {
  ingestionSchema,
  SqliteTenderStore,
} from '../modules/ingestion/adapters/sqlite-tender-store.ts';
import type { TenderCatalog, TenderStore } from '../modules/ingestion/index.ts';
import {
  journalPositionSchema,
  SqliteJournalPositions,
} from '../modules/notifications/adapters/sqlite-journal-positions.ts';
import {
  reminderSchema,
  SqliteReminderLog,
} from '../modules/notifications/adapters/sqlite-reminder-log.ts';
import type { JournalPositions, ReminderLog } from '../modules/notifications/index.ts';
import { JsonFileProfileStore } from '../modules/profiles/adapters/json-file-profile-store.ts';
import { MemoryProfileStore } from '../modules/profiles/adapters/memory-profile-store.ts';
import type { ProfileRepository } from '../modules/profiles/index.ts';
import { inMemoryDatabase, openDatabase } from '../platform/sqlite.ts';

export type Storage = {
  readonly tenders: TenderStore & TenderCatalog;
  readonly documents: DocumentTextStore & AttachmentStore;
  readonly analyses: AnalysisRepository;
  readonly reminders: ReminderLog;
  readonly journalPositions: JournalPositions;
  readonly profiles: ProfileRepository;
  readonly spendLedger: (limit: SpendLimit) => SpendLedger;
  readonly close: () => void;
};

const databaseFile = 'tender-agent.db';

const schemas = [
  ingestionSchema,
  documentSchema,
  analysisSchema,
  spendSchema,
  reminderSchema,
  journalPositionSchema,
];

export const openStorage = (dataDir: string | undefined, now: () => Date): Storage => {
  const path = dataDir === undefined ? inMemoryDatabase : join(dataDir, databaseFile);
  const database = openDatabase(path, schemas);
  return {
    tenders: new SqliteTenderStore(database, now),
    documents: new SqliteDocumentStore(database),
    analyses: new SqliteAnalysisRepository(database),
    reminders: new SqliteReminderLog(database, now),
    journalPositions: new SqliteJournalPositions(database),
    profiles: dataDir === undefined ? new MemoryProfileStore() : new JsonFileProfileStore(dataDir),
    spendLedger: (limit) => new SqliteSpendLedger(database, limit, now),
    close: () => database.close(),
  };
};
