import { setTimeout as delay } from 'node:timers/promises';
import { MemoryReminderLog } from '../modules/notifications/adapters/memory-reminder-log.ts';
import { TelegramGateway } from '../modules/notifications/adapters/telegram-gateway.ts';
import type { ChatGateway, Logger, Sleep } from '../modules/notifications/index.ts';
import { runPolling, runReminderTick } from '../modules/notifications/index.ts';
import type { AppConfig, TelegramConfig } from './config.ts';
import type { Workspace } from './workspace.ts';

export const sleep: Sleep = async (milliseconds, signal) => {
  await delay(milliseconds, undefined, { signal }).catch(() => undefined);
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const runReminderLoop = async (
  config: AppConfig,
  telegram: TelegramConfig,
  gateway: ChatGateway,
  workspace: Workspace,
  logger: Logger,
  signal: AbortSignal,
): Promise<void> => {
  const deps = {
    gateway,
    queries: workspace,
    log: new MemoryReminderLog(),
    logger,
    chatIds: [...telegram.allowedChatIds],
    offsetsHours: config.reminderOffsetsHours,
  };
  while (!signal.aborted) {
    try {
      const summary = await runReminderTick(deps, new Date());
      if (summary.sent > 0 || summary.failed > 0) {
        logger.info('reminders.tick', summary);
      }
    } catch (error) {
      logger.error('reminders.failed', { message: errorMessage(error) });
    }
    await sleep(config.reminderIntervalMs, signal);
  }
};

export const startTelegram = (
  config: AppConfig,
  workspace: Workspace,
  logger: Logger,
  signal: AbortSignal,
): Promise<void>[] => {
  const telegram = config.telegram;
  if (telegram === undefined) {
    logger.info('telegram.disabled', { reason: 'TELEGRAM_BOT_TOKEN is not set' });
    return [];
  }
  if (telegram.allowedChatIds.size === 0) {
    logger.warn('telegram.no_allowed_chats', {
      hint: 'send /start to the bot and add the chat id to TELEGRAM_ALLOWED_CHAT_IDS',
    });
  }

  const gateway = new TelegramGateway(telegram.token);
  const settings = {
    allowedChatIds: telegram.allowedChatIds,
    webUrl: config.publicUrl,
    deadlineListSize: 10,
  };
  const polling = runPolling(
    { gateway, queries: workspace, settings, sleep, logger, now: () => new Date() },
    signal,
  );
  const reminders = runReminderLoop(config, telegram, gateway, workspace, logger, signal);

  logger.info('telegram.started', { allowedChats: telegram.allowedChatIds.size });
  return [polling, reminders];
};
