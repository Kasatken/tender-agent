import type { Logger } from '../modules/notifications/index.ts';

type Level = 'info' | 'warn' | 'error';

export const createJsonLogger = (
  write: (line: string) => void = (line) => process.stdout.write(line),
): Logger => {
  const emit = (
    level: Level,
    event: string,
    fields: Readonly<Record<string, unknown>> = {},
  ): void => {
    write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`);
  };
  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
};

export const silentLogger: Logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
