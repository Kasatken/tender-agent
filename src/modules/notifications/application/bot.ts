import type { Logger, Sleep } from '../../../kernel/runtime.ts';
import { errorMessage } from '../../../kernel/runtime.ts';
import { buildDigest, formatMoscowTime } from '../domain/digest.ts';
import type { ReminderTarget } from '../domain/reminders.ts';
import { escapeHtml, telegramMessageLimit } from '../domain/telegram-text.ts';
import type { BotQueries, ChatGateway, DigestSelection, IncomingMessage } from './ports.ts';

export type BotSettings = {
  readonly allowedChatIds: ReadonlySet<number>;
  readonly webUrl: string | undefined;
  readonly deadlineListSize: number;
  readonly digestSize: number;
};

export const defaultListSizes = { deadlineListSize: 10, digestSize: 10 } as const;

export type ParsedCommand = { readonly name: string; readonly args: string };

const commandPattern = /^\/([a-z_]+)(?:@[\w_]+)?(?:\s+([\s\S]*))?$/i;

export const parseCommand = (text: string): ParsedCommand | undefined => {
  const match = commandPattern.exec(text.trim());
  return match === null
    ? undefined
    : { name: (match[1] ?? '').toLowerCase(), args: (match[2] ?? '').trim() };
};

const helpText = (settings: BotSettings): string =>
  [
    '<b>Тендерный помощник</b>',
    'Подбираю закупки 44-ФЗ и 223-ФЗ под профиль компании и напоминаю о сроках.',
    '',
    '/digest — подходящие закупки',
    '/deadlines — ближайшие сроки подачи',
    ...(settings.webUrl === undefined ? [] : ['/site — открыть веб-кабинет']),
    '/help — эта справка',
  ].join('\n');

const deniedText = (chatId: number): string =>
  [
    'Этот чат не подключён к помощнику.',
    `Ваш chat id: <code>${chatId}</code>`,
    'Попросите администратора добавить его в TELEGRAM_ALLOWED_CHAT_IDS.',
  ].join('\n');

const hoursLeftText = (hours: number): string => {
  if (hours < 1) {
    return 'меньше часа';
  }
  return hours < 48 ? `${hours} ч` : `${Math.floor(hours / 24)} дн`;
};

export const renderDeadlines = (
  targets: readonly ReminderTarget[],
  now: Date,
  limit: number,
): string => {
  const upcoming = targets
    .filter((target) => target.deadline.getTime() > now.getTime())
    .sort((left, right) => left.deadline.getTime() - right.deadline.getTime())
    .slice(0, limit);
  if (upcoming.length === 0) {
    return 'Открытых сроков подачи нет.';
  }
  const lines = upcoming.map((target, index) => {
    const hours = Math.floor((target.deadline.getTime() - now.getTime()) / 3_600_000);
    const heading = `${index + 1}. <b>${escapeHtml(target.title)}</b>`;
    const when = `${formatMoscowTime(target.deadline)} · осталось ${hoursLeftText(hours)}`;
    return `${heading}\n${when}`;
  });
  return ['<b>Ближайшие сроки подачи</b>', ...lines].join('\n\n');
};

const renderDigest = ({ entries, total }: DigestSelection): readonly string[] => {
  const messages = buildDigest(entries, telegramMessageLimit, total);
  return messages.length === 0
    ? ['Подходящих закупок пока нет. Проверьте профиль компании.']
    : messages;
};

export const replyTo = async (
  message: IncomingMessage,
  queries: BotQueries,
  settings: BotSettings,
  now: Date,
): Promise<readonly string[]> => {
  const command = parseCommand(message.text);
  if (!settings.allowedChatIds.has(message.chatId)) {
    return command?.name === 'start' || command?.name === 'help'
      ? [deniedText(message.chatId)]
      : [];
  }
  switch (command?.name) {
    case 'start':
    case 'help':
      return [helpText(settings)];
    case 'digest':
      return renderDigest(await queries.digest(settings.digestSize));
    case 'deadlines':
      return [renderDeadlines(await queries.upcomingDeadlines(), now, settings.deadlineListSize)];
    case 'site':
      return [
        settings.webUrl === undefined
          ? 'Веб-кабинет не настроен.'
          : `<a href="${escapeHtml(settings.webUrl)}">Открыть веб-кабинет</a>`,
      ];
    default:
      return ['Не знаю такой команды. Список команд: /help'];
  }
};

export type PollingDeps = {
  readonly gateway: ChatGateway;
  readonly queries: BotQueries;
  readonly settings: BotSettings;
  readonly sleep: Sleep;
  readonly logger: Logger;
  readonly now: () => Date;
};

const maxBackoffMs = 30_000;

export const runPolling = async (deps: PollingDeps, signal: AbortSignal): Promise<void> => {
  let offset: number | undefined;
  let failures = 0;
  while (!signal.aborted) {
    const received = await deps.gateway.receive(offset, signal);
    if (signal.aborted) {
      return;
    }
    if (!received.ok) {
      const error = received.error;
      if (error.kind === 'gateway.unauthorized') {
        deps.logger.error('telegram.unauthorized');
        return;
      }
      failures += 1;
      const delay =
        error.kind === 'gateway.rate_limited'
          ? error.retryAfterSeconds * 1000
          : Math.min(1000 * 2 ** Math.min(failures, 5), maxBackoffMs);
      deps.logger.warn('telegram.receive_failed', { kind: error.kind, delayMs: delay });
      await deps.sleep(delay, signal);
      continue;
    }
    failures = 0;
    offset = received.value.nextOffset ?? offset;
    for (const message of received.value.messages) {
      await handleMessage(deps, message);
    }
  }
};

const handleMessage = async (deps: PollingDeps, message: IncomingMessage): Promise<void> => {
  try {
    const replies = await replyTo(message, deps.queries, deps.settings, deps.now());
    for (const reply of replies) {
      const sent = await deps.gateway.send(message.chatId, reply);
      if (!sent.ok) {
        deps.logger.warn('telegram.send_failed', { kind: sent.error.kind, chatId: message.chatId });
        break;
      }
    }
  } catch (error) {
    deps.logger.error('telegram.handler_failed', { message: errorMessage(error) });
  }
};
