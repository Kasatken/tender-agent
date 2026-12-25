import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Application } from './bootstrap.ts';
import { createApplication } from './bootstrap.ts';
import { parseConfig } from './config.ts';
import { silentLogger } from './logger.ts';

const firstDay = new Date('2026-12-25T09:00:00Z');
const nextDay = new Date('2026-12-26T09:00:00Z');

let directory = '';
let paidCalls = 0;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'restart-'));
});

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

const openRouter: typeof fetch = async (input) => {
  if (String(input).endsWith('/models')) {
    const pricing = { prompt: '0.000001', completion: '0.000004' };
    const supported = { supported_parameters: ['structured_outputs'] };
    return Response.json({ data: [{ id: 'vendor/model', pricing, ...supported }] });
  }
  paidCalls += 1;
  const content = JSON.stringify({
    requirements: [],
    documents: [],
    deadlines: [],
    securities: [],
    risks: [],
  });
  return Response.json({
    model: 'vendor/model',
    choices: [{ finish_reason: 'stop', message: { content } }],
    usage: { prompt_tokens: 900, completion_tokens: 100, cost: 0.03 },
  });
};

const withApplication = async (
  moment: Date,
  use: (app: Application) => Promise<void>,
): Promise<void> => {
  const config = parseConfig({
    DATA_DIR: directory,
    OPENROUTER_API_KEY: 'sk-or-v1-0123456789abcdef0123456789abcdef',
    OPENROUTER_MODEL: 'vendor/model',
    OPENROUTER_MAX_COST_TOTAL_USD: '0.05',
  });
  assert.ok(config.ok);
  const app = await createApplication(config.value, () => moment, silentLogger, {
    fetch: openRouter,
  });
  try {
    await use(app);
  } finally {
    await app.close();
  }
};

const analyze = async (app: Application, position: number) => {
  const entry = (await app.workspace.feed()).relevant[position];
  assert.ok(entry && app.analysisJobs);
  const started = await app.analysisJobs.start(entry);
  await app.analysisJobs.settled();
  return { id: entry.id, started: started.kind, job: app.analysisJobs.status(entry.id) };
};

describe('restart with a data directory', () => {
  it('keeps paid analyses and never pays for them twice', async () => {
    let analyzed = '';
    await withApplication(firstDay, async (app) => {
      const { id, started } = await analyze(app, 0);
      assert.equal(started, 'started');
      analyzed = id;
    });
    assert.equal(paidCalls, 1);
    await withApplication(firstDay, async (app) => {
      const entry = await app.workspace.entry(analyzed);
      assert.equal(entry?.analysis?.source.kind, 'model');
      assert.equal((await app.analysisJobs?.start(entry!))?.kind, 'already_done');
    });
    assert.equal(paidCalls, 1);
  });

  it('keeps the spending limit, so restarting does not open a new budget', async () => {
    await withApplication(firstDay, async (app) => {
      const { job } = await analyze(app, 1);
      assert.equal(job.state, 'failed');
      assert.match(job.state === 'failed' ? job.message : '', /Исчерпан бюджет/);
    });
    assert.equal(paidCalls, 1);
  });

  it('brings demo tenders up to date on the next day', async () => {
    let deadlines: (Date | undefined)[] = [];
    const deadlinesOf = async (app: Application) =>
      (await app.workspace.feed()).relevant.map((entry) => entry.tender.applicationDeadline);
    await withApplication(firstDay, async (app) => {
      deadlines = await deadlinesOf(app);
    });
    await withApplication(nextDay, async (app) => {
      const moved = await deadlinesOf(app);
      assert.equal(moved.length, deadlines.length);
      assert.equal((moved[0]?.getTime() ?? 0) - (deadlines[0]?.getTime() ?? 0), 86_400_000);
    });
  });
});
