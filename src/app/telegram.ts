import type { Logger } from '../kernel/runtime.ts';
import { TelegramGateway } from '../modules/notifications/adapters/telegram-gateway.ts';
import type { JournalPositions, ReminderLog } from '../modules/notifications/index.ts';
import {
  defaultListSizes,
  runNewTendersTick,
  runPolling,
  runReminderTick,
} from '../modules/notifications/index.ts';
import type { PeriodicTask } from './background/periodic.ts';
import { runPeriodically, sleep } from './background/periodic.ts';
import type { AppConfig } from './config.ts';
import type { Workspace } from './workspace.ts';

export type TelegramDeps = {
  readonly workspace: Workspace;
  readonly reminders: ReminderLog;
  readonly journalPositions: JournalPositions;
  readonly logger: Logger;
  readonly signal: AbortSignal;
};

export const startTelegram = (
  config: AppConfig,
  { workspace, reminders, journalPositions, logger, signal }: TelegramDeps,
): Promise<void>[] => {
  const { telegram } = config;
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
  const chatIds = [...telegram.allowedChatIds];
  const settings = {
    ...defaultListSizes,
    allowedChatIds: telegram.allowedChatIds,
    webUrl: config.publicUrl,
  };
  const reminderJob = {
    gateway,
    queries: workspace,
    log: reminders,
    logger,
    chatIds,
    offsetsHours: config.reminderOffsetsHours,
  };
  const sendReminders = async (): Promise<void> => {
    const summary = await runReminderTick(reminderJob, new Date());
    if (summary.sent > 0 || summary.failed > 0) {
      logger.info('reminders.tick', summary);
    }
  };
  const newTendersJob = {
    gateway,
    queries: workspace,
    positions: journalPositions,
    logger,
    chatIds,
  };
  const sendNewTenders = async (): Promise<void> => {
    const summary = await runNewTendersTick(newTendersJob);
    if (summary.sent > 0 || summary.failed > 0) {
      logger.info('new_tenders.tick', summary);
    }
  };

  const polling = runPolling(
    { gateway, queries: workspace, settings, sleep, logger, now: () => new Date() },
    signal,
  );
  const tasks: PeriodicTask[] = [
    { name: 'reminders', intervalMs: config.reminderIntervalMs, run: sendReminders },
  ];
  if (config.newTendersEnabled) {
    tasks.push({
      name: 'new_tenders',
      intervalMs: config.newTendersIntervalMs,
      run: sendNewTenders,
    });
  }

  logger.info('telegram.started', {
    allowedChats: chatIds.length,
    newTenders: config.newTendersEnabled,
  });
  return [polling, ...tasks.map((task) => runPeriodically(task, logger, signal))];
};
