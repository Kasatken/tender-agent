import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { inMemoryDatabase, inTransaction, openDatabase } from './sqlite.ts';

const directories: string[] = [];

const freshPath = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'sqlite-'));
  directories.push(directory);
  return join(directory, 'nested', 'app.db');
};

after(async () => {
  await Promise.all(
    directories.map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

const notes = {
  component: 'notes',
  steps: ['CREATE TABLE notes (text TEXT NOT NULL) STRICT'],
};

const countNotes = (database: ReturnType<typeof openDatabase>): unknown =>
  database.prepare('SELECT COUNT(*) AS total FROM notes').get()?.['total'];

describe('sqlite database', () => {
  it('applies only new migration steps and keeps the data between runs', async () => {
    const path = await freshPath();
    const first = openDatabase(path, [notes]);
    first.exec(`INSERT INTO notes VALUES ('сохранено')`);
    first.close();
    const steps = [...notes.steps, 'ALTER TABLE notes ADD COLUMN pinned INTEGER'];
    const second = openDatabase(path, [{ ...notes, steps }]);
    assert.deepEqual(
      { ...second.prepare('SELECT * FROM notes').get() },
      {
        text: 'сохранено',
        pinned: null,
      },
    );
    second.close();
  });

  it('refuses a database written by a newer version instead of damaging it', async () => {
    const path = await freshPath();
    openDatabase(path, [notes]).close();
    assert.throws(() => openDatabase(path, [{ ...notes, steps: [] }]), /newer version/);
  });

  it('rolls a failed migration back completely', async () => {
    const path = await freshPath();
    const broken = { ...notes, steps: [...notes.steps, 'CREATE TABLE oops ('] };
    assert.throws(() => openDatabase(path, [broken]));
    const database = openDatabase(path, [notes]);
    assert.equal(countNotes(database), 0);
    database.close();
  });

  it('undoes every write of a failed transaction and stays usable', () => {
    const database = openDatabase(inMemoryDatabase, [notes]);
    const failing = () =>
      inTransaction(database, () => {
        database.exec(`INSERT INTO notes VALUES ('потеряется')`);
        throw new Error('stop');
      });
    assert.throws(failing, /stop/);
    assert.equal(countNotes(database), 0);
    inTransaction(database, () => database.exec(`INSERT INTO notes VALUES ('останется')`));
    assert.equal(countNotes(database), 1);
  });

  it('keeps the files readable only by the owner', async () => {
    const path = await freshPath();
    const database = openDatabase(path, [notes]);
    database.exec(`INSERT INTO notes VALUES ('x')`);
    const modeOf = async (file: string) => (await stat(file)).mode & 0o777;
    assert.equal(await modeOf(join(path, '..')), 0o700);
    assert.equal(await modeOf(path), 0o600);
    assert.equal(await modeOf(`${path}-wal`), 0o600);
    database.close();
  });
});
