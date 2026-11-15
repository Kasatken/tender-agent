import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

export type Page = {
  readonly send: (method: string, params?: Record<string, unknown>) => Promise<any>;
  readonly evaluate: (expression: string) => Promise<unknown>;
};

export type Browser = {
  readonly newPage: () => Promise<Page>;
  readonly close: () => Promise<void>;
};

const playwrightCache = join(homedir(), 'Library', 'Caches', 'ms-playwright');

const findHeadlessShell = (): string | undefined => {
  if (!existsSync(playwrightCache)) {
    return undefined;
  }
  const candidates = readdirSync(playwrightCache)
    .filter((name) => name.startsWith('chromium_headless_shell-'))
    .sort()
    .reverse();
  for (const folder of candidates) {
    const root = join(playwrightCache, folder);
    for (const platform of readdirSync(root)) {
      const binary = join(root, platform, 'chrome-headless-shell');
      if (existsSync(binary)) {
        return binary;
      }
    }
  }
  return undefined;
};

export const resolveChromePath = (): string => {
  const path = process.env['CHROME_PATH'] ?? findHeadlessShell();
  if (path === undefined || !existsSync(path)) {
    const hint = 'Set CHROME_PATH to a Chrome or chrome-headless-shell binary.';
    throw new Error(`Chromium not found. ${hint}`);
  }
  return path;
};

const waitForDevToolsUrl = (output: NodeJS.ReadableStream): Promise<string> =>
  new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Chromium did not start')), 15_000);
    output.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (match?.[1] !== undefined) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });

export const launchBrowser = async (chromePath: string): Promise<Browser> => {
  const profileDirectory = mkdtempSync(join(tmpdir(), 'tender-screens-'));
  const child = spawn(
    chromePath,
    [
      '--headless',
      '--remote-debugging-port=0',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--force-color-profile=srgb',
      `--user-data-dir=${profileDirectory}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const socket = new WebSocket(await waitForDevToolsUrl(child.stderr));
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map<number, Pending>();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    const waiter = message.id === undefined ? undefined : pending.get(message.id);
    if (waiter === undefined) {
      return;
    }
    pending.delete(message.id);
    if (message.error === undefined) {
      waiter.resolve(message.result);
    } else {
      waiter.reject(new Error(`${message.error.message}`));
    }
  });

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const newPage = async (): Promise<Page> => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const pageSend = (method: string, params?: Record<string, unknown>) =>
      send(method, params, sessionId);
    const evaluate = async (expression: string) => {
      const result = await pageSend('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      return result.result?.value;
    };
    return { send: pageSend, evaluate };
  };

  const close = async () => {
    socket.close();
    child.kill('SIGTERM');
    await delay(300);
    rmSync(profileDirectory, { recursive: true, force: true });
  };

  return { newPage, close };
};
