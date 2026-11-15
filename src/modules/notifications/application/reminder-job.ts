import { formatMoscowTime } from '../domain/digest.ts';
import type { Reminder } from '../domain/reminders.ts';
import { planReminders } from '../domain/reminders.ts';
import type { BotQueries, ChatGateway, Logger, ReminderLog } from './ports.ts';

export type ReminderJobDeps = {
  readonly gateway: ChatGateway;
  readonly queries: BotQueries;
  readonly log: ReminderLog;
  readonly logger: Logger;
  readonly chatIds: readonly number[];
  readonly offsetsHours: readonly number[];
};

export type ReminderTickSummary = { readonly sent: number; readonly failed: number };

const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const renderReminder = (reminder: Reminder): string =>
  [
    `⏰ <b>Осталось меньше ${reminder.offsetHours} ч</b> до окончания подачи заявок`,
    escapeHtml(reminder.title),
    `Срок: ${formatMoscowTime(reminder.deadline)}`,
  ].join('\n');

export const runReminderTick = async (
  deps: ReminderJobDeps,
  now: Date,
): Promise<ReminderTickSummary> => {
  const targets = await deps.queries.upcomingDeadlines();
  let sent = 0;
  let failed = 0;
  for (const chatId of deps.chatIds) {
    const recipientId = String(chatId);
    const plan = planReminders(
      recipientId,
      targets,
      deps.offsetsHours,
      await deps.log.sentKeys(recipientId),
      now,
    );
    if (plan.superseded.length > 0) {
      await deps.log.markSent(recipientId, plan.superseded);
    }
    for (const reminder of plan.send) {
      const result = await deps.gateway.send(chatId, renderReminder(reminder));
      if (result.ok) {
        await deps.log.markSent(recipientId, [reminder.idempotencyKey]);
        sent += 1;
      } else {
        failed += 1;
        deps.logger.warn('reminder.send_failed', { kind: result.error.kind, chatId });
      }
    }
  }
  return { sent, failed };
};
