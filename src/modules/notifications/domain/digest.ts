import type { Kopecks } from '../../../kernel/money.ts';
import { formatRubles } from '../../../kernel/money.ts';
import { escapeHtml, packBlocks, telegramMessageLimit, truncate } from './telegram-text.ts';

export type DigestEntry = {
  readonly title: string;
  readonly nmck: Kopecks | undefined;
  readonly deadline: Date | undefined;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly url: string;
};

const moscowOffsetMs = 3 * 3_600_000;

const twoDigits = (value: number): string => String(value).padStart(2, '0');

export const formatMoscowTime = (moment: Date): string => {
  const shifted = new Date(moment.getTime() + moscowOffsetMs);
  const day = twoDigits(shifted.getUTCDate());
  const month = twoDigits(shifted.getUTCMonth() + 1);
  const hours = twoDigits(shifted.getUTCHours());
  const minutes = twoDigits(shifted.getUTCMinutes());
  return `${day}.${month}.${shifted.getUTCFullYear()} ${hours}:${minutes} МСК`;
};

export const renderEntry = (entry: DigestEntry, position: number): string =>
  [
    `<b>${position}. ${escapeHtml(truncate(entry.title, 300))}</b>`,
    `НМЦК: ${entry.nmck === undefined ? 'не указана' : formatRubles(entry.nmck)}`,
    `Подача до: ${entry.deadline === undefined ? 'не указано' : formatMoscowTime(entry.deadline)}`,
    `Релевантность: ${Math.round(entry.score * 100)}%`,
    ...(entry.reasons.length > 0
      ? [`Почему: ${escapeHtml(truncate(entry.reasons.join('; '), 500))}`]
      : []),
    `<a href="${escapeHtml(entry.url)}">Карточка закупки</a>`,
  ].join('\n');

export const buildDigest = (
  entries: readonly DigestEntry[],
  limit = telegramMessageLimit,
  total = entries.length,
): readonly string[] => {
  if (entries.length === 0) {
    return [];
  }
  const ranked = [...entries].sort((left, right) => right.score - left.score);
  const blocks = ranked.map((entry, index) => renderEntry(entry, index + 1));
  const rest =
    total > ranked.length
      ? [`Показаны самые подходящие: ${ranked.length} из ${total}. Остальные в кабинете: /site`]
      : [];
  const header = `<b>Подходящие закупки: ${total}</b>`;
  return packBlocks(header, [...blocks, ...rest], limit).map((message) => message.text);
};
