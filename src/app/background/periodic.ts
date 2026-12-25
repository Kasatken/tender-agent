import { setTimeout as delay } from 'node:timers/promises';
import type { Logger, Sleep } from '../../kernel/runtime.ts';
import { errorMessage } from '../../kernel/runtime.ts';

export type PeriodicTask = {
  readonly name: string;
  readonly intervalMs: number;
  readonly run: () => Promise<void>;
};

export const sleep: Sleep = async (milliseconds, signal) => {
  await delay(milliseconds, undefined, { signal }).catch(() => undefined);
};

export const runPeriodically = async (
  { name, intervalMs, run }: PeriodicTask,
  logger: Logger,
  signal: AbortSignal,
): Promise<void> => {
  while (!signal.aborted) {
    try {
      await run();
    } catch (error) {
      logger.error(`${name}.failed`, { message: errorMessage(error) });
    }
    await sleep(intervalMs, signal);
  }
};
