import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from './lib/app-process.ts';

type Check = { readonly name: string; readonly run: () => Promise<string> };

const projectRoot = new URL('..', import.meta.url).pathname;
const dataDirectory = await mkdtemp(join(tmpdir(), 'smoke-'));
const settings = { DATA_DIR: dataDirectory };

let app = await startApp(projectRoot, settings);

const getText = async (path: string): Promise<string> => {
  const response = await fetch(`${app.baseUrl}${path}`);
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }
  return response.text();
};

const getJson = async (path: string, init?: RequestInit): Promise<any> => {
  const response = await fetch(`${app.baseUrl}${path}`, init);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}: ${JSON.stringify(body)}`);
  }
  return body;
};

const sendJson = (path: string, method: string, body: unknown) =>
  getJson(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const samplePdf = join(projectRoot, 'src/modules/documents/adapters/fixtures/notice.pdf');

const expect = (condition: boolean, message: string): void => {
  if (!condition) {
    throw new Error(message);
  }
};

const assetsReferencedBy = (html: string): string[] =>
  [...html.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js|svg))"/g)].map((match) => match[1] ?? '');

const relativeImports = (source: string): string[] =>
  [...source.matchAll(/from\s+'(\.{1,2}\/[^']+)'/g)].map((match) => match[1] ?? '');

const loadModuleGraph = async (entry: string): Promise<number> => {
  const visited = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const path = queue.shift() ?? '';
    if (visited.has(path)) {
      continue;
    }
    visited.add(path);
    const source = await getText(path);
    for (const specifier of relativeImports(source)) {
      queue.push(new URL(specifier, `http://local${path}`).pathname);
    }
  }
  return visited.size;
};

const checks: readonly Check[] = [
  {
    name: 'Главная страница и все её стили и скрипты',
    run: async () => {
      const html = await getText('/');
      const assets = assetsReferencedBy(html);
      await Promise.all(assets.map(getText));
      return `${assets.length} файлов`;
    },
  },
  {
    name: 'Все ES-модули фронтенда и их импорты',
    run: async () => `${await loadModuleGraph('/js/app.js')} модулей`,
  },
  {
    name: 'Подборка: ранжирование и статистика',
    run: async () => {
      const overview = await getJson('/api/overview');
      expect(overview.stats.total === 10, `ожидалось 10 закупок, пришло ${overview.stats.total}`);
      expect(overview.stats.relevant > 0, 'нет подходящих закупок');
      return `${overview.stats.relevant} из ${overview.stats.total} подходят`;
    },
  },
  {
    name: 'Подборка: сортировка и страницы считает сервер',
    run: async () => {
      const deadlines: string[] = [];
      for (const offset of [0, 2, 4]) {
        const query = `show=relevant&sort=deadline&limit=2&offset=${offset}`;
        const page = await getJson(`/api/overview?${query}`);
        deadlines.push(...page.items.map((item: any) => item.deadline));
      }
      expect(deadlines.join() === [...deadlines].sort().join(), 'сроки идут не по порядку');
      return `${deadlines.length} закупок на трёх страницах`;
    },
  },
  {
    name: 'Карточка закупки с проверенными цитатами',
    run: async () => {
      const overview = await getJson('/api/overview?show=relevant&limit=1');
      const tender = await getJson(`/api/tenders/${encodeURIComponent(overview.items[0].id)}`);
      const { total, verified } = tender.analysis.verification;
      expect(tender.analysis.checklist.length > 0, 'пустой чек-лист');
      return `чек-лист из ${tender.analysis.checklist.length} пунктов, цитат ${verified}/${total}`;
    },
  },
  {
    name: 'Изменения в закупке: что было и что стало',
    run: async () => {
      const { items } = await getJson('/api/overview?show=relevant');
      const revised = items.filter((item: any) => item.isRevised);
      expect(revised.length > 0, 'нет закупок с новой редакцией');
      const tender = await getJson(`/api/tenders/${encodeURIComponent(revised[0].id)}`);
      const [{ terms, obligations }] = tender.revisions;
      const changes = terms.length + obligations.added.length + obligations.removed.length;
      expect(changes > 0, 'новая редакция без изменений');
      return `${revised.length} закупки, в первой ${changes} изменений`;
    },
  },
  {
    name: 'Документ PDF читается и удаляется',
    run: async () => {
      const { items } = await getJson('/api/overview?show=relevant&limit=1');
      const documents = `/api/tenders/${encodeURIComponent(items[0].id)}/documents`;
      const added = await getJson(documents, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'notice.pdf' },
        body: await readFile(samplePdf),
      });
      expect(added.pages === 3, `прочитано страниц: ${added.pages}`);
      expect(added.unreadPages.join() === '3', 'скан не отмечен');
      await getJson(`${documents}/${added.documentId}`, { method: 'DELETE' });
      return `страниц ${added.pages}, без текста ${added.unreadPages.length}`;
    },
  },
  {
    name: 'Календарь сроков',
    run: async () => {
      const calendar = await getJson('/api/calendar');
      expect(calendar.events.length > 0, 'нет событий');
      return `${calendar.events.length} событий`;
    },
  },
  {
    name: 'Профиль: чтение, сохранение и валидация',
    run: async () => {
      const { profile } = await getJson('/api/profile');
      await sendJson('/api/profile', 'PUT', profile);
      const invalid = await fetch(`${app.baseUrl}/api/profile`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...profile, okpd2: ['abc'] }),
      });
      expect(invalid.status === 422, `неверный профиль вернул ${invalid.status}`);
      return 'сохранение и ошибка 422 работают';
    },
  },
  {
    name: 'Бот отвечает на /digest и /deadlines',
    run: async () => {
      const digest = await sendJson('/api/bot/simulate', 'POST', { text: '/digest' });
      const deadlines = await sendJson('/api/bot/simulate', 'POST', { text: '/deadlines' });
      expect(digest.replies[0].includes('Подходящие закупки'), 'дайджест пустой');
      expect(deadlines.replies[0].includes('сроки'), 'нет списка сроков');
      return `${digest.replies.length + deadlines.replies.length} сообщения`;
    },
  },
  {
    name: 'Перезапуск сохраняет данные и завершается без потерь',
    run: async () => {
      const { profile } = await getJson('/api/profile');
      await sendJson('/api/profile', 'PUT', { ...profile, keywords: ['перезапуск'] });
      const before = await getJson('/api/overview');
      const exitCode = await app.stop();
      expect(exitCode === 0, `сервер завершился с кодом ${exitCode}`);
      const files = await readdir(dataDirectory);
      expect(!files.some((file) => file.endsWith('-wal')), 'база закрыта не полностью');
      app = await startApp(projectRoot, settings);
      const after = await getJson('/api/overview');
      expect(JSON.stringify(after.stats) === JSON.stringify(before.stats), 'статистика изменилась');
      const restored = await getJson('/api/profile');
      expect(restored.profile.keywords[0] === 'перезапуск', 'профиль не сохранился');
      return `${after.stats.total} закупок и профиль на месте`;
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    const detail = await check.run();
    process.stdout.write(`  ✓ ${check.name} — ${detail}\n`);
  } catch (error) {
    failed += 1;
    process.stdout.write(`  ✗ ${check.name}: ${error instanceof Error ? error.message : error}\n`);
  }
}

await app.stop();
await rm(dataDirectory, { recursive: true, force: true });

if (failed > 0) {
  const summary = `${failed} из ${checks.length} проверок не прошли`;
  process.stdout.write(`\n${summary}. Лог сервера:\n${app.logs()}`);
  process.exitCode = 1;
} else {
  process.stdout.write(`\nВсе ${checks.length} проверок прошли.\n`);
}
