import { once } from 'node:events';
import type { Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Logger } from '../kernel/runtime.ts';
import { defaultExtractorOptions } from '../modules/documents/adapters/worker-text-extractor.ts';
import { runPeriodically } from './background/periodic.ts';
import type { Application } from './bootstrap.ts';
import { createApplication } from './bootstrap.ts';
import { parseConfig } from './config.ts';
import { allowedHostnames } from './http/host-guard.ts';
import { createApiRouter } from './http/routes.ts';
import { createHttpServer } from './http/server.ts';
import { StaticFiles } from './http/static-files.ts';
import { createJsonLogger } from './logger.ts';
import { startTelegram } from './telegram.ts';

type Running = {
  readonly app: Application;
  readonly server: Server;
  readonly background: readonly Promise<void>[];
  readonly shutdown: AbortController;
  readonly logger: Logger;
};

const webRoot = fileURLToPath(new URL('../../web/', import.meta.url));
const maxRequestBodyBytes = 64 * 1024;
const maxDocumentBytes = defaultExtractorOptions.limits.maxFileBytes;
const forcedShutdownAfterMs = 10_000;

const stopGracefully = async (
  { app, server, background, shutdown, logger }: Running,
  signalName: string,
): Promise<void> => {
  logger.info('app.stopping', { signal: signalName });
  shutdown.abort();
  const serverClosed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  const finished = Promise.all([serverClosed, ...background]).then(() => app.close());
  const forcedClose = delay(forcedShutdownAfterMs).then(() => server.closeAllConnections());
  await Promise.race([finished, forcedClose]);
  logger.info('app.stopped');
  process.exit(0);
};

const main = async (): Promise<void> => {
  const logger = createJsonLogger();
  const parsedConfig = parseConfig(process.env);
  if (!parsedConfig.ok) {
    logger.error('config.invalid', { errors: parsedConfig.error });
    process.exitCode = 1;
    return;
  }
  const config = parsedConfig.value;
  const now = () => new Date();

  const shutdown = new AbortController();
  const { signal } = shutdown;
  const app = await createApplication(config, now, logger, { signal });
  const { workspace, analysisJobs, updates, reminders, journalPositions } = app;
  const router = createApiRouter({
    ...app,
    now,
    publicUrl: config.publicUrl,
    meta: {
      demo: true,
      botEnabled: config.telegram !== undefined,
      model: analysisJobs?.modelName ?? null,
      maxFileBytes: maxDocumentBytes,
    },
  });
  const server = createHttpServer({
    router,
    files: new StaticFiles(webRoot),
    logger,
    maxBodyBytes: maxRequestBodyBytes,
    maxFileBytes: maxDocumentBytes,
    allowedHosts: allowedHostnames(config),
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 120_000;
  server.listen(config.port, config.host);
  await once(server, 'listening');
  logger.info('http.listening', { url: config.publicUrl });

  const ingestion = { name: 'ingestion', intervalMs: config.ingestIntervalMs };
  const background = [
    runPeriodically({ ...ingestion, run: () => updates.run() }, logger, signal),
    ...startTelegram(config, { workspace, reminders, journalPositions, logger, signal }),
  ];

  const onSignal = (signalName: string) => () => {
    if (!signal.aborted) {
      void stopGracefully({ app, server, background, shutdown, logger }, signalName);
    }
  };
  process.once('SIGINT', onSignal('SIGINT'));
  process.once('SIGTERM', onSignal('SIGTERM'));
};

await main();
