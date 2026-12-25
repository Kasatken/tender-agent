import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { Application } from '../bootstrap.ts';
import { createApplication } from '../bootstrap.ts';
import { parseConfig } from '../config.ts';
import { silentLogger } from '../logger.ts';
import { allowedHostnames, isAllowedHost } from './host-guard.ts';
import { createApiRouter } from './routes.ts';
import { resolveInside, StaticFiles } from './static-files.ts';
import { createHttpServer } from './server.ts';

const now = () => new Date('2026-11-14T09:00:00Z');

let app: Application;
let server: Server;
let base = '';
let webRoot = '';

before(async () => {
  webRoot = await mkdtemp(join(tmpdir(), 'web-'));
  await mkdir(join(webRoot, 'js', 'core'), { recursive: true });
  await writeFile(join(webRoot, 'js', 'app.js'), `import './core/dom.js';`);
  await writeFile(join(webRoot, 'js', 'core', 'dom.js'), 'export const h = 1;');
  await writeFile(join(webRoot, 'js', 'theme-boot.js'), 'document.title;');
  await writeFile(
    join(webRoot, 'index.html'),
    `<!doctype html><head><title>x</title><script type="module" src="/js/app.js"></script>
    <link rel="icon" href="/favicon.svg"></head>${'<p>padding</p>'.repeat(200)}`,
  );
  const config = parseConfig({ PORT: '0' });
  assert.ok(config.ok);
  app = await createApplication(config.value, now, silentLogger);
  const router = createApiRouter({
    ...app,
    now,
    publicUrl: 'http://localhost:8080',
    meta: { demo: true, botEnabled: false, model: null, maxFileBytes: 200_000 },
  });
  server = createHttpServer({
    router,
    files: new StaticFiles(webRoot),
    logger: silentLogger,
    maxBodyBytes: 4096,
    maxFileBytes: 200_000,
    allowedHosts: allowedHostnames({ host: '127.0.0.1', publicUrl: 'https://cabinet.test' }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await app.close();
  await rm(webRoot, { recursive: true, force: true });
});

const getJson = async (path: string): Promise<{ status: number; body: any }> => {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, body: await response.json() };
};

const putProfile = (body: string, type = 'application/json') =>
  fetch(`${base}/api/profile`, { method: 'PUT', headers: { 'content-type': type }, body });

describe('http api', () => {
  it('serves a ranked overview with readiness and stats over the demo pipeline', async () => {
    const { status, body } = await getJson('/api/overview');
    assert.equal(status, 200);
    assert.equal(body.stats.total, 10);
    assert.equal(body.stats.relevant + body.stats.ineligible, 10);
    const scores = body.items.map((item: any) => item.verdict.score);
    assert.deepEqual(
      scores,
      [...scores].sort((left: number, right: number) => right - left),
    );
    assert.ok(body.items.every((item: any) => item.verdict.reasons.length > 0));
  });

  it('names what is missing and what to check by hand for every card', async () => {
    const { body } = await getJson('/api/overview');
    for (const item of body.items) {
      assert.equal(item.attention.missing.length, item.readiness.gaps);
      assert.equal(item.attention.manual.length, item.readiness.manual);
    }
    const server = body.items.find((item: any) => item.registryNumber === '32615498765');
    assert.match(server.attention.missing[0], /^Лицензия ФСБ/);
  });

  it('filters by law, text and relevance, and paginates', async () => {
    const byLaw = await getJson('/api/overview?law=223-FZ');
    assert.ok(byLaw.body.items.every((item: any) => item.law === '223-FZ'));
    const byText = await getJson(`/api/overview?q=${encodeURIComponent('НОУТБУК')}`);
    assert.deepEqual(
      byText.body.items.map((item: any) => item.registryNumber),
      ['0373100012326000117'],
    );
    const relevant = await getJson('/api/overview?show=relevant&limit=2&offset=1');
    assert.equal(relevant.body.items.length, 2);
    assert.equal(relevant.body.total, relevant.body.stats.relevant);
  });

  it('sorts and filters by readiness on the server, before cutting the page', async () => {
    const byDeadline = await getJson('/api/overview?show=relevant&sort=deadline&limit=3');
    const everyDeadline = (await getJson('/api/overview?show=relevant')).body.items
      .map((item: any) => item.deadline)
      .sort();
    assert.deepEqual(
      byDeadline.body.items.map((item: any) => item.deadline),
      everyDeadline.slice(0, 3),
    );
    const gaps = await getJson('/api/overview?state=gaps&limit=1');
    assert.equal(gaps.body.items[0].readiness.state, 'gaps');
    assert.equal(gaps.body.total, gaps.body.stats.gaps);
    const unknown = await getJson('/api/overview?sort=magic&state=magic');
    assert.equal(unknown.body.total, 10);
  });

  it('returns chosen tenders by id wherever they stand in the ranking', async () => {
    const { items } = (await getJson('/api/overview')).body;
    const last = items.at(-1);
    const chosen = await getJson(`/api/tenders?ids=${last.id},44-FZ:404,${items[0].id}`);
    assert.deepEqual(chosen.body.items, [last, items[0]]);
    assert.deepEqual((await getJson('/api/tenders')).body.items, []);
    const flood = Array.from({ length: 201 }, (_, index) => `44-FZ:${index}`).join(',');
    assert.equal((await getJson(`/api/tenders?ids=${flood}`)).status, 400);
  });

  it('compresses large answers and leaves small ones alone', async () => {
    const encoding = async (path: string, accept: string): Promise<string | null> => {
      const response = await fetch(`${base}${path}`, { headers: { 'accept-encoding': accept } });
      await response.json();
      return response.headers.get('content-encoding');
    };
    assert.equal(await encoding('/api/overview', 'gzip'), 'gzip');
    assert.equal(await encoding('/api/overview', 'identity'), null);
    assert.equal(await encoding('/api/health', 'gzip'), null);
  });

  it('tells monitoring when tenders were last updated', async () => {
    const { body } = await getJson('/api/health');
    assert.deepEqual(body, {
      status: 'ok',
      tenders: { updatedAt: now().toISOString(), failure: null },
    });
  });

  it('returns a tender with verified citations and the rejected phantom requirement', async () => {
    const { status, body } = await getJson(
      `/api/tenders/${encodeURIComponent('223-FZ:32615498765')}`,
    );
    assert.equal(status, 200);
    assert.equal(body.readiness.state, 'gaps');
    assert.equal(body.analysis.verification.rejected.length, 1);
    assert.equal(body.readiness.unconfirmed, 1);
    const license = body.analysis.checklist.find((item: any) =>
      item.statement.startsWith('Лицензия ФСБ'),
    );
    assert.equal(license.status, 'missing');
    assert.equal(license.citation.page, 2);
    assert.equal((await getJson('/api/tenders/nope')).status, 404);
  });

  it('lists calendar events in chronological order', async () => {
    const { body } = await getJson('/api/calendar');
    const times = body.events.map((event: any) => event.at);
    assert.deepEqual(times, [...times].sort());
    assert.ok(body.events.some((event: any) => event.kind === 'application_end'));
  });

  it('reports every profile problem at once and keeps the old profile', async () => {
    const response = await putProfile(
      JSON.stringify({ okpd2: ['xx'], regions: ['7'], nmckMinRubles: 'abc', keywords: [] }),
    );
    assert.equal(response.status, 422);
    const body: any = await response.json();
    const fields = body.error.fields.map((field: any) => field.field).sort();
    assert.deepEqual(fields, ['nmckMin', 'okpd2', 'regions']);
    assert.ok((await getJson('/api/profile')).body.profile.okpd2.includes('26.20'));
  });

  it('applies a new profile and re-ranks immediately', async () => {
    const current = (await getJson('/api/profile')).body.profile;
    const response = await putProfile(
      JSON.stringify({ ...current, regions: ['78'], okpd2: ['33.13'], nmckMinRubles: '' }),
    );
    assert.equal(response.status, 200);
    const { body } = await getJson('/api/overview?show=relevant');
    assert.deepEqual(
      body.items.map((item: any) => item.registryNumber),
      ['0172200001926000045'],
    );
    await putProfile(JSON.stringify(current));
  });

  it('rejects bad content types, bodies, routes and methods', async () => {
    assert.equal((await putProfile('{}', 'text/plain')).status, 415);
    assert.equal((await putProfile('{"a":', 'application/json')).status, 400);
    assert.equal((await putProfile(JSON.stringify({ keywords: ['x'.repeat(5000)] }))).status, 413);
    assert.equal((await fetch(`${base}/api/unknown`)).status, 404);
    const method = await fetch(`${base}/api/profile`, { method: 'DELETE' });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get('allow'), 'GET, PUT');
  });
});

const rawStatus = async (target: string, host: string): Promise<string> => {
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  socket.write(`GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
  let answer = '';
  for await (const chunk of socket) {
    answer += String(chunk);
  }
  return answer.split(' ')[1] ?? '';
};

describe('hostile requests', () => {
  it('survives malformed request targets', async () => {
    for (const target of ['//', '//[', '/\\', 'http://[', '*']) {
      assert.match(await rawStatus(target, 'localhost'), /^(200|400|404)$/, target);
    }
    assert.equal((await getJson('/api/health')).status, 200);
  });

  it('answers only to its own host names, so DNS rebinding cannot read the profile', async () => {
    assert.equal(await rawStatus('/api/profile', 'evil.example'), '421');
    assert.equal(await rawStatus('/api/profile', 'localhost.evil.example:8080'), '421');
    assert.equal(await rawStatus('/api/profile', 'localhost:8080'), '200');
    assert.equal(await rawStatus('/api/profile', 'cabinet.test'), '200');
  });

  it('does not treat a wildcard address as a host name', () => {
    const allowed = allowedHostnames({ host: '0.0.0.0', publicUrl: 'http://10.0.0.5:8080' });
    assert.equal(isAllowedHost('0.0.0.0:8080', allowed), false);
    assert.equal(isAllowedHost('10.0.0.5:8080', allowed), true);
    assert.equal(isAllowedHost('[::1]:8080', allowed), true);
    assert.equal(isAllowedHost(undefined, allowed), false);
  });
});

describe('bot simulator', () => {
  const simulate = (body: unknown) =>
    fetch(`${base}/api/bot/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('answers commands with the same replies the real bot sends', async () => {
    const response = await simulate({ text: '/digest' });
    assert.equal(response.status, 200);
    const body: any = await response.json();
    assert.match(body.replies[0], /Подходящие закупки: 6/);
  });

  it('rejects anything that is not a short text message', async () => {
    assert.equal((await simulate({ text: 42 })).status, 400);
    assert.equal((await simulate({ text: 'x'.repeat(501) })).status, 400);
  });
});

describe('static files', () => {
  it('serves index with security headers, gzip and conditional requests', async () => {
    const response = await fetch(`${base}/`, { headers: { 'accept-encoding': 'gzip' } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    const etag = response.headers.get('etag') ?? '';
    const again = await fetch(`${base}/`, { headers: { 'if-none-match': etag } });
    assert.equal(again.status, 304);
  });

  it('lets browsers keep versioned files forever and preloads every module', async () => {
    const html = await (await fetch(`${base}/`)).text();
    const version = /src="\/v\/([\w-]{16})\/js\/app\.js"/.exec(html)?.[1];
    assert.ok(version);
    assert.ok(html.includes(`<link rel="modulepreload" href="/v/${version}/js/core/dom.js">`));
    assert.ok(!html.includes('js/theme-boot.js"'));
    assert.ok(html.includes('href="/favicon.svg"'));
    const cacheControl = async (path: string): Promise<string | null> =>
      (await fetch(`${base}${path}`)).headers.get('cache-control');
    assert.match((await cacheControl(`/v/${version}/js/core/dom.js`)) ?? '', /immutable/);
    assert.equal(await cacheControl('/v/0000000000000000/js/app.js'), 'no-cache');
    assert.equal(await cacheControl('/js/app.js'), 'no-cache');
    assert.equal(await cacheControl('/'), 'no-cache');
    assert.equal((await fetch(`${base}/v/${version}/js/missing.js`)).status, 404);
    assert.equal((await fetch(`${base}/v/${version}/%2e%2e/%2e%2e/etc/passwd.txt`)).status, 404);
  });

  it('publishes a new version once a file changes', async () => {
    const files = new StaticFiles(webRoot);
    const page = async (from: StaticFiles) => (await from.load('/'))?.body.toString('utf8');
    const before = await page(files);
    assert.equal(await page(new StaticFiles(webRoot)), before);
    const version = /\/v\/([\w-]{16})\//.exec(before ?? '')?.[1];
    await writeFile(join(webRoot, 'js', 'core', 'dom.js'), 'export const h = 22;');
    const changed = await files.load(`/v/${version}/js/core/dom.js`);
    assert.equal(changed?.body.toString('utf8'), 'export const h = 22;');
    assert.equal(changed?.cacheControl, 'no-cache');
    assert.notEqual(await page(new StaticFiles(webRoot)), before);
  });

  it('never resolves outside the web root', () => {
    assert.equal(resolveInside('/srv/web', '/../secret'), undefined);
    assert.equal(resolveInside('/srv/web', '/%2e%2e/secret'), undefined);
    assert.equal(resolveInside('/srv/web', '/a%00b'), undefined);
    assert.equal(resolveInside('/srv/web', '/%E0%A4%A'), undefined);
    assert.equal(resolveInside('/srv/web', '/css/app.css'), '/srv/web/css/app.css');
    assert.equal(resolveInside('/srv/web', '/'), '/srv/web/index.html');
  });

  it('refuses a model analysis while no model is configured', async () => {
    const overview = await getJson('/api/overview');
    const id = overview.body.items[0].id;
    const response = await fetch(`${base}/api/tenders/${id}/analysis`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 409);
    const problem: any = await response.json();
    assert.equal(problem.error.code, 'analysis.disabled');
    const detail = await getJson(`/api/tenders/${id}`);
    assert.equal(detail.body.analysisJob.available, false);
  });
});
