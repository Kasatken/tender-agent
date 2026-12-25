import type { Logger } from '../../../kernel/runtime.ts';
import { formatMoscowTime } from '../domain/digest.ts';
import type { Reminder } from '../domain/reminders.ts';
import { planReminders } from '../domain/reminders.ts';
import { escapeHtml, packBlocks, truncate } from '../domain/telegram-text.ts';
import type { BotQueries, ChatGateway, ReminderLog } from './ports.ts';

export type ReminderJobDeps = {
  readonly gateway: ChatGateway;
  readonly queries: BotQueries;
  readonly log: ReminderLog;
  readonly logger: Logger;
  readonly chatIds: readonly number[];
  readonly offsetsHours: readonly number[];
};

export type ReminderTickSummary = { readonly sent: number; readonly failed: number };

type ReminderMessage = { readonly html: string; readonly keys: readonly string[] };

const maxTitleLength = 300;

const heading = (offsetHours: number): string =>
  `⏰ <b>Осталось меньше ${offsetHours} ч</b> до окончания подачи заявок`;

const renderReminder = ({ title, deadline }: Reminder): string =>
  `${escapeHtml(truncate(title, maxTitleLength))}\nСрок: ${formatMoscowTime(deadline)}`;

const reminderMessages = (reminders: readonly Reminder[]): readonly ReminderMessage[] => {
  const byOffset = Map.groupBy(reminders, (reminder) => reminder.offsetHours);
  const mostUrgentFirst = [...byOffset].sort(([left], [right]) => left - right);
  return mostUrgentFirst.flatMap(([offsetHours, group]) => {
    let packed = 0;
    return packBlocks(heading(offsetHours), group.map(renderReminder)).map(({ text, blocks }) => {
      const keys = group.slice(packed, packed + blocks).map((item) => item.idempotencyKey);
      packed += blocks;
      return { html: text, keys };
    });
  });
};

const remindChat = async (
  deps: ReminderJobDeps,
  chatId: number,
  messages: readonly ReminderMessage[],
): Promise<ReminderTickSummary> => {
  let sent = 0;
  for (const { html, keys } of messages) {
    const result = await deps.gateway.send(chatId, html);
    if (!result.ok) {
      deps.logger.warn('reminder.send_failed', { kind: result.error.kind, chatId });
      return { sent, failed: keys.length };
    }
    await deps.log.markSent(String(chatId), keys);
    sent += keys.length;
  }
  return { sent, failed: 0 };
};

export const runReminderTick = async (
  deps: ReminderJobDeps,
  now: Date,
): Promise<ReminderTickSummary> => {
  const targets = await deps.queries.upcomingDeadlines();
  let sent = 0;
  let failed = 0;
  for (const chatId of deps.chatIds) {
    const recipientId = String(chatId);
    const alreadySent = await deps.log.sentKeys(recipientId);
    const plan = planReminders(recipientId, targets, deps.offsetsHours, alreadySent, now);
    if (plan.superseded.length > 0) {
      await deps.log.markSent(recipientId, plan.superseded);
    }
    const outcome = await remindChat(deps, chatId, reminderMessages(plan.send));
    sent += outcome.sent;
    failed += outcome.failed;
  }
  return { sent, failed };
};
