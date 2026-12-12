import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from './lib/app-process.ts';
import type { Page } from './lib/cdp.ts';
import { launchBrowser, resolveChromePath } from './lib/cdp.ts';

type Viewport = { readonly width: number; readonly height: number; readonly mobile: boolean };

type Shot = {
  readonly file: string;
  readonly path: string;
  readonly viewport: Viewport;
  readonly theme: 'dark' | 'light';
  readonly prepare?: string;
};

const desktop: Viewport = { width: 1440, height: 960, mobile: false };
const phone: Viewport = { width: 390, height: 844, mobile: true };
const settleAfterLoadMs = 2200;
const settleAfterPrepareMs = 1600;
const serverTenderId = encodeURIComponent('223-FZ:32615498765');

const openFirstGap = `document.querySelector('.plan__item details')?.setAttribute('open', '')`;
const askBotForDeadlines = `document.querySelectorAll('.commands button')[1]?.click()`;
const fillWorkBoard = `(() => {
  const stages = {
    '223-FZ:32615498765': 'study',
    '44-FZ:0373100012326000117': 'prepare',
    '223-FZ:32615512344': 'submitted',
  };
  localStorage.setItem('shortlist', JSON.stringify(stages));
  location.reload();
})()`;
const scrollToCards = `document.querySelector('.list-head')?.scrollIntoView()`;

const shots: readonly Shot[] = [
  { file: 'feed-dark.png', path: '/', viewport: desktop, theme: 'dark' },
  { file: 'feed-light.png', path: '/', viewport: desktop, theme: 'light' },
  {
    file: 'tender-sheet.png',
    path: `/#/tender/${serverTenderId}`,
    viewport: desktop,
    theme: 'dark',
    prepare: openFirstGap,
  },
  { file: 'calendar.png', path: '/#/calendar', viewport: desktop, theme: 'dark' },
  {
    file: 'bot.png',
    path: '/#/bot',
    viewport: desktop,
    theme: 'light',
    prepare: askBotForDeadlines,
  },
  { file: 'profile.png', path: '/#/profile', viewport: desktop, theme: 'dark' },
  { file: 'mobile-feed.png', path: '/', viewport: phone, theme: 'dark', prepare: scrollToCards },
  {
    file: 'mobile-sheet.png',
    path: `/#/tender/${serverTenderId}`,
    viewport: phone,
    theme: 'light',
  },
  {
    file: 'work.png',
    path: '/#/work',
    viewport: desktop,
    theme: 'dark',
    prepare: fillWorkBoard,
  },
];

const projectRoot = new URL('..', import.meta.url).pathname;
const outputDirectory = join(projectRoot, 'docs', 'screenshots');

const waitForLoad = async (page: Page): Promise<void> => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if ((await page.evaluate('document.readyState')) === 'complete') {
      return;
    }
    await delay(100);
  }
};

const capture = async (page: Page, baseUrl: string, shot: Shot): Promise<void> => {
  await page.send('Emulation.setDeviceMetricsOverride', {
    width: shot.viewport.width,
    height: shot.viewport.height,
    deviceScaleFactor: 2,
    mobile: shot.viewport.mobile,
  });
  await page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: shot.theme }],
  });
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.send('Page.navigate', { url: `${baseUrl}${shot.path}` });
  await waitForLoad(page);
  await page.evaluate('document.fonts.ready.then(() => true)');
  await delay(settleAfterLoadMs);
  if (shot.prepare !== undefined) {
    await page.evaluate(shot.prepare);
    await delay(settleAfterPrepareMs);
  }
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(outputDirectory, shot.file), Buffer.from(data, 'base64'));
  process.stdout.write(`  ✓ ${shot.file}\n`);
};

mkdirSync(outputDirectory, { recursive: true });
const app = await startApp(projectRoot);
const browser = await launchBrowser(resolveChromePath());
try {
  const page = await browser.newPage();
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  for (const shot of shots) {
    await capture(page, app.baseUrl, shot);
  }
  process.stdout.write(`\nСкриншоты сохранены в ${outputDirectory}\n`);
} finally {
  await browser.close();
  await app.stop();
}
