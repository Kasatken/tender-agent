import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Application } from '../bootstrap.ts';
import { createApplication } from '../bootstrap.ts';
import { parseConfig } from '../config.ts';
import { allowedHostnames } from '../http/host-guard.ts';
import { createApiRouter } from '../http/routes.ts';
import { createHttpServer } from '../http/server.ts';
import { StaticFiles } from '../http/static-files.ts';
import { silentLogger } from '../logger.ts';

export type TestServer = {
  readonly app: Application;
  readonly request: (path: string, init?: RequestInit) => Promise<{ status: number; body: any }>;
  readonly stop: () => Promise<void>;
};

const publicUrl = 'http://localhost:8080';
const maxFileBytes = 200_000;

export const startServer = async (
  now: () => Date,
  env: Readonly<Record<string, string>> = {},
  fetchImpl?: typeof fetch,
): Promise<TestServer> => {
  const config = parseConfig(env);
  assert.ok(config.ok);
  const options = fetchImpl === undefined ? {} : { fetch: fetchImpl };
  const app = await createApplication(config.value, now, silentLogger, options);
  const model = app.analysisJobs?.modelName ?? null;
  const server = createHttpServer({
    router: createApiRouter({
      ...app,
      now,
      publicUrl,
      meta: { demo: true, botEnabled: false, model, maxFileBytes },
    }),
    files: new StaticFiles('/nonexistent'),
    logger: silentLogger,
    maxBodyBytes: 4096,
    maxFileBytes,
    allowedHosts: allowedHostnames({ host: '127.0.0.1', publicUrl }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    app,
    request: async (path, init) => {
      const response = await fetch(`${base}${path}`, init);
      return { status: response.status, body: await response.json() };
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await app.close();
    },
  };
};
