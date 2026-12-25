import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LawSyncReport } from '../modules/ingestion/index.ts';
import { silentLogger } from './logger.ts';
import type { TenderPipeline } from './tender-updates.ts';
import { TenderUpdates } from './tender-updates.ts';

const report: LawSyncReport = {
  law: '44-FZ',
  inserted: 0,
  updated: 0,
  unchanged: 5,
  caughtUp: true,
  failure: undefined,
};

const down: LawSyncReport = {
  ...report,
  caughtUp: false,
  failure: { kind: 'source.unavailable', retryable: true, detail: 'timeout' },
};

const setup = () => {
  let clock = new Date('2026-12-25T09:00:00Z');
  let next: TenderPipeline = async () => [];
  let refreshes = 0;
  const updates = new TenderUpdates({
    pipeline: () => next(),
    onChanged: async () => {
      refreshes += 1;
    },
    logger: silentLogger,
    now: () => clock,
  });
  const run = async (at: string, pipeline: TenderPipeline): Promise<void> => {
    clock = new Date(at);
    next = pipeline;
    await updates.run();
  };
  return { updates, run, refreshes: () => refreshes };
};

describe('tender updates', () => {
  it('re-ranks only when something was stored', async () => {
    const { run, refreshes } = setup();
    await run('2026-12-25T09:00:00Z', async () => [report]);
    assert.equal(refreshes(), 0);
    await run('2026-12-25T09:30:00Z', async () => [{ ...report, updated: 1 }]);
    assert.equal(refreshes(), 1);
  });

  it('shows how old the data is while the source is down', async () => {
    const { updates, run } = setup();
    const fresh = new Date('2026-12-25T09:00:00Z');
    await run('2026-12-25T09:00:00Z', async () => [report]);
    await run('2026-12-25T10:00:00Z', async () => [report, down]);
    assert.deepEqual(updates.status(), {
      lastSuccessAt: fresh,
      lastFailure: { at: new Date('2026-12-25T10:00:00Z'), kind: 'source.unavailable' },
    });
    const crash = run('2026-12-25T11:00:00Z', async () => {
      throw new Error('boom');
    });
    await assert.rejects(crash, /boom/);
    assert.equal(updates.status().lastFailure?.kind, 'pipeline.crashed');
    assert.deepEqual(updates.status().lastSuccessAt, fresh);
    await run('2026-12-25T12:00:00Z', async () => [report]);
    assert.equal(updates.status().lastFailure, undefined);
  });
});
