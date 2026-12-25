import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SchemaMigrations = { readonly component: string; readonly steps: readonly string[] };

export const inMemoryDatabase = ':memory:';

const createForOwnerOnly = (path: string): void => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  closeSync(openSync(path, 'a', 0o600));
};

export const inTransaction = <T>(database: DatabaseSync, work: () => T): T => {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    if (database.isTransaction) {
      database.exec('ROLLBACK');
    }
    throw error;
  }
};

const appliedSteps = (database: DatabaseSync, component: string): number => {
  const row = database
    .prepare('SELECT version FROM schema_versions WHERE component = ?')
    .get(component);
  return typeof row?.['version'] === 'number' ? row['version'] : 0;
};

const migrateComponent = (database: DatabaseSync, { component, steps }: SchemaMigrations): void => {
  inTransaction(database, () => {
    const applied = appliedSteps(database, component);
    if (applied > steps.length) {
      throw new Error(`Schema of ${component} was created by a newer version of the app`);
    }
    for (const step of steps.slice(applied)) {
      database.exec(step);
    }
    database
      .prepare('INSERT OR REPLACE INTO schema_versions (component, version) VALUES (?, ?)')
      .run(component, steps.length);
  });
};

export const openDatabase = (
  path: string,
  migrations: readonly SchemaMigrations[],
): DatabaseSync => {
  if (path !== inMemoryDatabase) {
    createForOwnerOnly(path);
  }
  const database = new DatabaseSync(path);
  try {
    database.exec('PRAGMA busy_timeout = 5000');
    database.exec('PRAGMA journal_mode = WAL');
    database.exec(
      'CREATE TABLE IF NOT EXISTS schema_versions ' +
        '(component TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT',
    );
    for (const migration of migrations) {
      migrateComponent(database, migration);
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
};
