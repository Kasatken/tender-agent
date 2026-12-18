import { once } from 'node:events';
import type { Server } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { Logger } from '../modules/notifications/index.ts';
import { createApplication } from './bootstrap.ts';
import { parseConfig } from './config.ts';
import { allowedHostnames } from './http/host-guard.ts';
import { createApiRouter } from './http/routes.ts';
import { createHttpServer } from './http/server.ts';
import { StaticFiles } from './http/static-files.ts';
import { createJsonLogger } from './logger.ts';
import { startTelegram } from './telegram.ts';

const webRoot = fileURLToPath(new URL('../../web/', import.meta.url));
const maxRequestBodyBytes = 64 * 1024;
const forcedShutdownAfterMs = 10_000;

const stopGracefully = async (
  server: Server,
  background: readonly Promise<void>[],
  shutdown: AbortController,
  logger: Logger,
  signalName: string,
): Promise<void> => {
  logger.info('app.stopping', { signal: signalName });
  shutdown.abort();
  const serverClosed = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  const forcedClose = delay(forcedShutdownAfterMs).then(() => server.closeAllConnections());
  await Promise.race([Promise.all([serverClosed, ...background]), forcedClose]);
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
  const app = await createApplication(config, now, logger, { signal: shutdown.signal });
  const router = createApiRouter({
    workspace: app.workspace,
    library: app.library,
    analysisJobs: app.analysisJobs,
    now,
    publicUrl: config.publicUrl,
    meta: {
      demo: true,
      botEnabled: config.telegram !== undefined,
      verification: app.verification,
      model: app.analysisJobs?.modelName ?? null,
    },
  });
  const server = createHttpServer({
    router,
    files: new StaticFiles(webRoot),
    logger,
    maxBodyBytes: maxRequestBodyBytes,
    allowedHosts: allowedHostnames(config),
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.listen(config.port, config.host);
  await once(server, 'listening');
  logger.info('http.listening', { url: config.publicUrl });

  const background = startTelegram(config, app.workspace, logger, shutdown.signal);

  const onSignal = (signalName: string) => () => {
    if (!shutdown.signal.aborted) {
      void stopGracefully(server, background, shutdown, logger, signalName);
    }
  };
  process.once('SIGINT', onSignal('SIGINT'));
  process.once('SIGTERM', onSignal('SIGTERM'));
};

await main();
