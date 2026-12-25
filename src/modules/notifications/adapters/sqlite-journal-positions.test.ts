import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import { journalPositionSchema, SqliteJournalPositions } from './sqlite-journal-positions.ts';

describe('sqlite journal positions', () => {
  it('remembers the last position of every recipient and tells zero from unknown', async () => {
    const database = openDatabase(inMemoryDatabase, [journalPositionSchema]);
    const positions = new SqliteJournalPositions(database);
    assert.equal(await positions.find('1'), undefined);
    await positions.save('1', 0);
    assert.equal(await positions.find('1'), 0);
    await positions.save('1', 7);
    await positions.save('-100500', 3);
    assert.equal(await positions.find('1'), 7);
    assert.equal(await positions.find('-100500'), 3);
    assert.equal(await positions.find('2'), undefined);
  });
});
