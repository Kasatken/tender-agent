import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { silentLogger } from '../logger.ts';
import { createPacer } from './pacer.ts';
import { runPeriodically } from './periodic.ts';

describe('periodic task', () => {
  it('survives failures, reports them and stops on shutdown', async () => {
    const controller = new AbortController();
    const errors: unknown[] = [];
    let runs = 0;
    const task = {
      name: 'ingestion',
      intervalMs: 1,
      run: async () => {
        runs += 1;
        if (runs === 1) {
          throw new Error('источник недоступен');
        }
        controller.abort();
      },
    };
    const logger = {
      ...silentLogger,
      error: (event: string, fields?: Readonly<Record<string, unknown>>) => {
        errors.push([event, fields]);
      },
    };
    await runPeriodically(task, logger, controller.signal);
    assert.equal(runs, 2);
    assert.deepEqual(errors, [['ingestion.failed', { message: 'источник недоступен' }]]);
  });

  it('does not wait for the next interval when the app stops', async () => {
    const controller = new AbortController();
    const started = performance.now();
    const loop = runPeriodically(
      { name: 'reminders', intervalMs: 60_000, run: async () => undefined },
      silentLogger,
      controller.signal,
    );
    setTimeout(() => controller.abort(), 5);
    await loop;
    assert.ok(performance.now() - started < 5_000);
  });
});

describe('pacer', () => {
  it('asks for a pause once per slice and lets waiting work run during it', async () => {
    let clock = 0;
    let served = 0;
    const pacer = createPacer(8, () => clock);
    clock = 7;
    assert.equal(pacer.isDue(), false);
    clock = 8;
    assert.equal(pacer.isDue(), true);
    setImmediate(() => {
      served += 1;
    });
    await pacer.pause();
    assert.equal(served, 1);
    assert.equal(pacer.isDue(), false);
    clock = 16;
    assert.equal(pacer.isDue(), true);
  });
});
