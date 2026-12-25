import { startApp } from './lib/app-process.ts';
import { summarize } from './lib/latency.ts';

const projectRoot = new URL('..', import.meta.url).pathname;
const tenders = Number(process.argv[2] ?? 20_000);
const requestsPerScenario = 100;
const maxP95Ms = 100;
const maxPauseMs = 250;

if (!Number.isSafeInteger(tenders) || tenders < 10 || tenders > 200_000) {
  process.stderr.write('Укажите число закупок от 10 до 200000: npm run bench -- 50000\n');
  process.exit(1);
}

const startedAt = performance.now();
const app = await startApp(projectRoot, { DEMO_TENDERS: String(tenders), DATA_DIR: '' });

const timed = async (path: string, init?: RequestInit): Promise<number> => {
  const sentAt = performance.now();
  const response = await fetch(`${app.baseUrl}${path}`, init);
  await response.arrayBuffer();
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }
  return performance.now() - sentAt;
};

const readJson = async (path: string): Promise<any> =>
  (await fetch(`${app.baseUrl}${path}`)).json();

const print = (name: string, samples: readonly number[]): number => {
  const { median, p95, max } = summarize(samples);
  const columns = [median, p95, max].map((value) => value.toFixed(1).padStart(9)).join('');
  process.stdout.write(`  ${name.padEnd(38)}${columns}\n`);
  return p95;
};

const measure = async (name: string, path: string): Promise<number> => {
  await timed(path);
  const samples: number[] = [];
  for (let request = 0; request < requestsPerScenario; request += 1) {
    samples.push(await timed(path));
  }
  return print(name, samples);
};

const pausesWhileReranking = async (): Promise<readonly number[]> => {
  const { profile } = await readJson('/api/profile');
  const save = {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...profile, keywords: ['сервер', 'лот'] }),
  };
  await timed('/api/profile', save);
  let ranked = false;
  const ranking = timed('/api/overview?limit=40').then(() => {
    ranked = true;
  });
  const pauses: number[] = [];
  while (!ranked) {
    pauses.push(await timed('/api/health'));
  }
  await ranking;
  return pauses;
};

try {
  await readJson('/api/overview?limit=1');
  const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
  const { stats, items } = await readJson('/api/overview?show=relevant&limit=1');
  process.stdout.write(`\nЗакупок: ${stats.total}, подходят: ${stats.relevant}. `);
  process.stdout.write(`Загрузка с нуля: ${seconds} с\n\n`);
  process.stdout.write(`  ${''.padEnd(38)}  медиана      p95     макс, мс\n`);
  const p95 = [
    await measure('Первая страница подборки', '/api/overview?limit=40'),
    await measure('Сортировка по сроку', '/api/overview?limit=40&sort=deadline'),
    await measure('Поиск по тексту', `/api/overview?limit=40&q=${encodeURIComponent('ноутбук')}`),
    await measure('Карточка закупки', `/api/tenders/${encodeURIComponent(items[0].id)}`),
    await measure('Календарь сроков', '/api/calendar'),
  ];
  const pauses = await pausesWhileReranking();
  print('Паузы сервера при пересчёте подборки', pauses);
  const slow = Math.max(...p95) > maxP95Ms || summarize(pauses).max > maxPauseMs;
  const verdict = slow ? 'Медленнее нормы' : 'В норме';
  process.stdout.write(`\n${verdict}: p95 до ${maxP95Ms} мс, пауза до ${maxPauseMs} мс.\n`);
  process.exitCode = slow ? 1 : 0;
} finally {
  await app.stop();
}
