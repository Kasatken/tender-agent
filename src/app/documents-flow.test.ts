import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  buildDocx,
  buildZip,
  wordParagraph,
} from '../modules/documents/adapters/testing/zip-builder.ts';
import type { TestServer } from './testing/start-server.ts';
import { startServer } from './testing/start-server.ts';

const now = () => new Date('2026-11-14T09:00:00Z');
const servers = '/api/tenders/223-FZ:32615498765';
const laptops = '/api/tenders/44-FZ:0373100012326000117';
const requirement = 'Участник должен иметь склад площадью не менее 500 кв. м в Москве.';

const openRouterSettings = {
  OPENROUTER_API_KEY: 'sk-or-v1-0123456789abcdef0123456789abcdef',
  OPENROUTER_MODEL: 'vendor/model',
};

const prompts: string[] = [];

const openRouter: typeof fetch = async (input, init) => {
  if (String(input).endsWith('/models')) {
    const pricing = { prompt: '0.000001', completion: '0.000004' };
    const supported = { supported_parameters: ['structured_outputs'] };
    return Response.json({ data: [{ id: 'vendor/model', pricing, ...supported }] });
  }
  const prompt = String(JSON.parse(String(init?.body)).messages[1].content);
  prompts.push(prompt);
  const uploaded = /<page documentId="(upload-\w+)" page="(\d+)"[^>]*>\n([^\n]+)/.exec(prompt);
  const egrul = /<page documentId="([^"]+)" page="2"[^>]*>[\s\S]*?(Выписка из ЕГРЮЛ[^\n]+)/.exec(
    prompt,
  );
  const cite = (documentId = '', page = '', quote = '') => ({
    documentId,
    page: Number(page),
    quote,
  });
  const content = JSON.stringify({
    requirements: [],
    documents: [
      { name: 'Выписка из ЕГРЮЛ', mandatory: true, citation: cite(egrul?.[1], '2', egrul?.[2]) },
      ...(uploaded === null
        ? []
        : [
            {
              name: 'Выписка из ЕГРЮЛ, новое условие',
              mandatory: true,
              citation: cite(uploaded[1], uploaded[2], uploaded[3]),
            },
          ]),
    ],
    deadlines: [],
    securities: [],
    risks: [],
  });
  return Response.json({
    model: 'vendor/model',
    choices: [{ finish_reason: 'stop', message: { content } }],
    usage: { prompt_tokens: 900, completion_tokens: 100, cost: 0.001 },
  });
};

const upload = (server: TestServer, path: string, file: Uint8Array, name = 'ТЗ.docx') =>
  server.request(`${path}/documents`, {
    method: 'POST',
    headers: {
      'content-type': 'application/octet-stream',
      'x-file-name': encodeURIComponent(name),
    },
    body: Buffer.from(file),
  });

const analyze = async (server: TestServer, path: string): Promise<any> => {
  const headers = { 'content-type': 'application/json' };
  const started = await server.request(`${path}/analysis`, { method: 'POST', headers, body: '{}' });
  assert.equal(started.status, 202);
  await server.app.analysisJobs?.settled();
  return (await server.request(path)).body;
};

const fixture = (name: string) =>
  readFile(new URL(`../modules/documents/adapters/fixtures/${name}`, import.meta.url));

describe('documents added by the user', () => {
  let server: TestServer;

  before(async () => {
    server = await startServer(now, openRouterSettings, openRouter);
  });

  after(() => server.stop());

  it('reads a docx, asks for a new analysis and returns to the old one after removal', async () => {
    const original = (await server.request(laptops)).body;
    assert.equal(original.readiness.state, 'ready');
    const file = buildDocx(wordParagraph(requirement));
    const added = await upload(server, laptops, file, 'C:\\Папка\\ТЗ на склад.docx');
    assert.equal(added.status, 201);
    assert.deepEqual([added.body.pages, added.body.unreadPages], [1, []]);

    const changed = (await server.request(laptops)).body;
    assert.equal(changed.readiness.state, 'not_analyzed');
    assert.equal(changed.analysis, null);
    const { documentId } = added.body;
    assert.deepEqual(changed.documents.at(-1), {
      documentId,
      name: 'ТЗ на склад.docx',
      url: null,
      isAttached: true,
      pages: 1,
      unreadPages: [],
    });
    assert.equal((await upload(server, laptops, file)).body.documentId, documentId);
    assert.equal((await server.request(laptops)).body.documents.length, 2);

    const remove = () => server.request(`${laptops}/documents/${documentId}`, { method: 'DELETE' });
    assert.equal((await remove()).status, 200);
    assert.equal((await remove()).status, 404);
    const restored = (await server.request(laptops)).body;
    assert.deepEqual(restored.analysis, original.analysis);
    assert.equal(restored.readiness.state, 'ready');
  });

  it('gives the model real text and marks pages of a docx as approximate', async () => {
    const { documentId } = (await upload(server, laptops, buildDocx(wordParagraph(requirement))))
      .body;
    const detail = await analyze(server, laptops);
    assert.ok(prompts.at(-1)?.includes(requirement));
    const citations = detail.analysis.checklist.map((item: any) => item.citation);
    const fromUpload = citations.find((item: any) => item.documentId === documentId);
    assert.equal(fromUpload.quote, requirement);
    assert.equal(fromUpload.isPageApproximate, true);
    const fromNotice = citations.find((item: any) => item.documentId !== documentId);
    assert.equal(fromNotice.isPageApproximate, false);
    await server.request(`${laptops}/documents/${documentId}`, { method: 'DELETE' });
  });

  it('never calls a tender ready while a page is unread', async () => {
    const { documentId } = (await upload(server, laptops, await fixture('notice.pdf'), 'a.pdf'))
      .body;
    const detail = await analyze(server, laptops);
    assert.equal(detail.readiness.gaps, 0);
    assert.equal(detail.readiness.unreadPages, 1);
    assert.equal(detail.readiness.state, 'manual');
    assert.deepEqual(detail.documents.at(-1).unreadPages, [3]);
    assert.ok(!prompts.at(-1)?.includes(`documentId="${documentId}" page="3"`));
    await server.request(`${laptops}/documents/${documentId}`, { method: 'DELETE' });
  });

  it('explains refusals in plain words and changes nothing', async () => {
    const reasons: [Uint8Array, number, RegExp][] = [
      [await fixture('locked.pdf'), 422, /паролем/],
      [buildZip([{ name: 'ТЗ.docx', content: 'x' }]), 422, /архив/],
      [Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 422, /\.doc/],
      [Buffer.from('текст'), 422, /только PDF и DOCX/],
      [Buffer.alloc(0), 400, /пустой/],
      [Buffer.alloc(200_001), 413, /большой/],
    ];
    for (const [file, status, message] of reasons) {
      const { status: actual, body } = await upload(server, laptops, file);
      assert.equal(actual, status, String(message));
      assert.match(body.error.message, message);
    }
    assert.equal((await server.request(laptops)).body.documents.length, 1);
    const docx = buildDocx(wordParagraph(requirement));
    assert.equal((await upload(server, '/api/tenders/44-FZ:404', docx)).status, 404);
    const asJson = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
    assert.equal((await server.request(`${laptops}/documents`, asJson)).status, 415);
  });

  it('accepts a file without a usable name', async () => {
    const response = await server.request(`${laptops}/documents`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': '%E0%A4%A' },
      body: Buffer.from(buildDocx(wordParagraph(requirement))),
    });
    assert.equal(response.status, 201);
    const { documents } = (await server.request(laptops)).body;
    assert.equal(documents.at(-1).name, 'Документ без названия');
    const { documentId } = response.body;
    await server.request(`${laptops}/documents/${documentId}`, { method: 'DELETE' });
  });
});

describe('tender revisions', () => {
  let server: TestServer;

  before(async () => {
    server = await startServer(now, openRouterSettings, openRouter);
  });

  after(() => server.stop());

  it('shows what the customer changed: deadline, money and requirements', async () => {
    const { isRevised, revisions } = (await server.request(servers)).body;
    assert.equal(isRevised, true);
    assert.equal(revisions.length, 1);
    const [{ version, publishedAt, terms, obligations }] = revisions;
    assert.equal(version, 2);
    assert.equal(publishedAt, '2026-11-13T07:00:00.000Z');
    assert.deepEqual(terms, [
      {
        kind: 'deadline',
        label: 'Срок подачи',
        before: '2026-11-15T09:00:00.000Z',
        after: '2026-11-16T09:00:00.000Z',
      },
      { kind: 'nmck', label: 'НМЦК', before: 1_190_000_000, after: 1_240_000_000 },
      {
        kind: 'application_security',
        label: 'Обеспечение заявки',
        before: 23_800_000,
        after: 24_800_000,
      },
      {
        kind: 'contract_security',
        label: 'Обеспечение контракта',
        before: 119_000_000,
        after: 124_000_000,
      },
    ]);
    assert.equal(obligations.added.length, 1);
    assert.match(obligations.added[0].statement, /^Лицензия ФСБ/);
    assert.equal(obligations.added[0].citation.page, 2);
    assert.deepEqual(obligations.removed, []);
  });

  it('names a requirement that is gone', async () => {
    const [{ obligations }] = (await server.request(laptops)).body.revisions;
    assert.deepEqual(obligations.added, []);
    assert.equal(obligations.removed.length, 1);
    assert.match(obligations.removed[0].statement, /исполненных контрактов/);
    assert.match(obligations.removed[0].citation.documentName, /Извещение/);
  });

  it('waits for an analysis before speaking about new requirements', async () => {
    const { documentId } = (await upload(server, servers, buildDocx(wordParagraph(requirement))))
      .body;
    const waiting = (await server.request(servers)).body.revisions[0].obligations;
    assert.equal(waiting.added, null);
    assert.deepEqual(waiting.removed, []);
    await server.request(`${servers}/documents/${documentId}`, { method: 'DELETE' });
  });

  it('marks changed tenders in the list and leaves the others alone', async () => {
    const { items } = (await server.request('/api/overview')).body;
    const revised = items.filter((item: any) => item.isRevised);
    assert.deepEqual(revised.map((item: any) => item.registryNumber).sort(), [
      '0373100012326000117',
      '32615498765',
    ]);
    const other = items.find((item: any) => !item.isRevised);
    assert.deepEqual((await server.request(`/api/tenders/${other.id}`)).body.revisions, []);
  });
});

describe('documents after a restart', () => {
  let directory = '';

  before(async () => {
    directory = await mkdtemp(join(tmpdir(), 'documents-'));
  });

  after(() => rm(directory, { recursive: true, force: true }));

  it('keeps added documents and their analysis', async () => {
    const env = { ...openRouterSettings, DATA_DIR: directory };
    const first = await startServer(now, env, openRouter);
    await upload(first, laptops, buildDocx(wordParagraph(requirement)), 'Склад.docx');
    const analyzed = await analyze(first, laptops);
    await first.stop();
    const second = await startServer(now, env, openRouter);
    const { documents, analysis, analysisJob } = (await second.request(laptops)).body;
    await second.stop();
    assert.equal(documents.at(-1).name, 'Склад.docx');
    assert.equal(analysisJob.source.kind, 'model');
    assert.deepEqual(analysis, analyzed.analysis);
  });
});
