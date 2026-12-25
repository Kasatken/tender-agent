import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { Application } from './bootstrap.ts';
import { createApplication } from './bootstrap.ts';
import { parseConfig } from './config.ts';
import { allowedHostnames } from './http/host-guard.ts';
import { createApiRouter } from './http/routes.ts';
import { createHttpServer } from './http/server.ts';
import { StaticFiles } from './http/static-files.ts';
import { silentLogger } from './logger.ts';

const now = () => new Date('2026-11-14T09:00:00Z');
const fabricated = 'Участник обязан иметь собственный завод на территории Антарктиды';

type Page = { documentId: string; page: number; text: string };

const pagesOf = (prompt: string): Page[] =>
  [...prompt.matchAll(/<page documentId="([^"]+)" page="(\d+)"[^>]*>\n([\s\S]*?)\n<\/page>/g)].map(
    (match) => ({ documentId: match[1] ?? '', page: Number(match[2]), text: match[3] ?? '' }),
  );

const fakeAnswer = (prompt: string) => {
  const pages = pagesOf(prompt);
  const first = pages[0];
  assert.ok(first);
  const requirementPage = pages.find((page) => page.text.includes('Требования к участникам'));
  const realLine = requirementPage?.text.split('\n')[1] ?? '';
  const deadline = /окончания срока подачи заявок: (\d\d)\.(\d\d)\.(\d{4}) (\d\d:\d\d)/.exec(
    first.text,
  );
  return {
    requirements: [
      {
        category: 'other',
        statement: 'Требование из документации',
        citation: {
          documentId: requirementPage?.documentId,
          page: requirementPage?.page,
          quote: realLine,
        },
      },
      {
        category: 'other',
        statement: 'Завод в Антарктиде',
        citation: { documentId: first.documentId, page: first.page, quote: fabricated },
      },
    ],
    documents: [],
    deadlines: deadline
      ? [
          {
            kind: 'application_end',
            at: `${deadline[3]}-${deadline[2]}-${deadline[1]}T${deadline[4]}:00+03:00`,
            citation: { documentId: first.documentId, page: first.page, quote: deadline[0] },
          },
        ]
      : [],
    securities: [],
    risks: [],
  };
};

let completions = 0;

const fakeOpenRouter: typeof fetch = async (input, init) => {
  const url = String(input);
  if (url.endsWith('/models')) {
    return Response.json({
      data: [
        {
          id: 'vendor/model',
          pricing: { prompt: '0.000001', completion: '0.000004' },
          supported_parameters: ['structured_outputs'],
        },
      ],
    });
  }
  completions += 1;
  const body = JSON.parse(String(init?.body));
  const content = JSON.stringify(fakeAnswer(body.messages[1].content));
  return Response.json({
    model: 'vendor/model',
    choices: [{ finish_reason: 'stop', message: { content } }],
    usage: { prompt_tokens: 3000, completion_tokens: 400, cost: 0.0046 },
  });
};

let app: Application;
let server: Server;
let base = '';

before(async () => {
  const config = parseConfig({
    PORT: '0',
    OPENROUTER_API_KEY: 'sk-or-v1-0123456789abcdef0123456789abcdef',
    OPENROUTER_MODEL: 'vendor/model',
  });
  assert.ok(config.ok);
  app = await createApplication(config.value, now, silentLogger, { fetch: fakeOpenRouter });
  const router = createApiRouter({
    ...app,
    now,
    publicUrl: 'http://localhost:8080',
    meta: { demo: true, botEnabled: false, model: 'vendor/model', maxFileBytes: 200_000 },
  });
  server = createHttpServer({
    router,
    files: new StaticFiles('/nonexistent'),
    logger: silentLogger,
    maxBodyBytes: 4096,
    maxFileBytes: 200_000,
    allowedHosts: allowedHostnames({ host: '127.0.0.1', publicUrl: 'http://localhost:8080' }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await app.close();
});

const getJson = async (path: string): Promise<any> => (await fetch(`${base}${path}`)).json();

const analyze = (id: string) =>
  fetch(`${base}/api/tenders/${id}/analysis`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

const waitForModel = async (id: string): Promise<any> => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const detail = await getJson(`/api/tenders/${id}`);
    if (detail.analysisJob.state === 'failed') {
      assert.fail(detail.analysisJob.message);
    }
    if (detail.analysisJob.source?.kind === 'model' && detail.analysisJob.state === 'idle') {
      return detail;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('analysis did not finish');
};

describe('model analysis over http', () => {
  it('replaces the demo analysis with a verified model analysis', async () => {
    const overview = await getJson('/api/overview');
    const target = overview.items.find((item: any) => item.verdict.kind === 'relevant');
    const before = await getJson(`/api/tenders/${target.id}`);
    assert.equal(before.analysisJob.available, true);
    assert.equal(before.analysisJob.source.kind, 'demo');

    const started = await analyze(target.id);
    assert.equal(started.status, 202);

    const detail = await waitForModel(target.id);
    assert.equal(detail.analysisJob.source.model, 'vendor/model');
    assert.equal(detail.analysisJob.source.costUsd, 0.0046);
    const rejected = detail.analysis.verification.rejected.map((item: any) => item.quote);
    assert.deepEqual(rejected, [fabricated]);
    assert.ok(detail.analysis.verification.verified >= 1);
    assert.equal(detail.readiness.unconfirmed, 1);
    assert.notEqual(detail.readiness.state, 'ready');
  });

  it('answers a repeat request from the cache without paying again', async () => {
    const overview = await getJson('/api/overview');
    const target = overview.items.find((item: any) => item.verdict.kind === 'relevant');
    const paid = completions;
    const again = await analyze(target.id);
    assert.equal(again.status, 200);
    const body: any = await again.json();
    assert.equal(body.started, 'already_done');
    assert.equal(completions, paid);
  });

  it('refuses tenders the company cannot take part in', async () => {
    const overview = await getJson('/api/overview');
    const ineligible = overview.items.find((item: any) => item.verdict.kind === 'ineligible');
    assert.ok(ineligible);
    const response = await analyze(ineligible.id);
    assert.equal(response.status, 409);
  });
});
