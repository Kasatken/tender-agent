import { startApp } from './lib/app-process.ts';

type Check = { readonly name: string; readonly run: () => Promise<string> };

const projectRoot = new URL('..', import.meta.url).pathname;

const app = await startApp(projectRoot);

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

if (failed > 0) {
  const summary = `${failed} из ${checks.length} проверок не прошли`;
  process.stdout.write(`\n${summary}. Лог сервера:\n${app.logs()}`);
  process.exitCode = 1;
} else {
  process.stdout.write(`\nВсе ${checks.length} проверок прошли.\n`);
}
