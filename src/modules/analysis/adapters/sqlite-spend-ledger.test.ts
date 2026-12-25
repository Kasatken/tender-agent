import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import { spendSchema, SqliteSpendLedger } from './sqlite-spend-ledger.ts';

const dayMs = 24 * 3_600_000;
const limit = { limitMicros: 100_000, windowMs: 30 * dayMs };

const setup = () => {
  const database = openDatabase(inMemoryDatabase, [spendSchema]);
  let now = Date.parse('2026-12-25T09:00:00Z');
  const open = () => new SqliteSpendLedger(database, limit, () => new Date(now));
  return {
    open,
    ledger: open(),
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
  };
};

const exceeded = (remainingMicros: number, requestedMicros: number) => ({
  ok: false,
  error: { kind: 'budget.exceeded', remainingMicros, requestedMicros },
});

describe('sqlite spend ledger', () => {
  it('counts money reserved by calls that are still running', async () => {
    const { ledger } = setup();
    const [first, second] = await Promise.all([
      ledger.reserve('a', 60_000),
      ledger.reserve('b', 60_000),
    ]);
    assert.equal(first.ok, true);
    assert.deepEqual(second, exceeded(40_000, 60_000));
  });

  it('gives back what a call did not spend and adds what it overspent', async () => {
    const { ledger } = setup();
    const cheap = await ledger.reserve('a', 60_000);
    assert.ok(cheap.ok);
    await ledger.settle(cheap.value, 10_000);
    const costly = await ledger.reserve('b', 60_000);
    assert.ok(costly.ok);
    await ledger.settle(costly.value, 85_000);
    assert.deepEqual(await ledger.reserve('c', 6_000), exceeded(5_000, 6_000));
  });

  it('remembers spending after a restart, including calls cut off by a crash', async () => {
    const { ledger, open } = setup();
    await ledger.reserve('interrupted', 70_000);
    assert.deepEqual(await open().reserve('next', 40_000), exceeded(30_000, 40_000));
  });

  it('frees the budget once the spending leaves the window', async () => {
    const { ledger, advance } = setup();
    await ledger.reserve('a', 100_000);
    advance(limit.windowMs - 1);
    assert.equal((await ledger.reserve('b', 1)).ok, false);
    advance(1);
    assert.equal((await ledger.reserve('b', 100_000)).ok, true);
  });
});
