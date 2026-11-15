import type { Kopecks } from '../../../kernel/money.ts';
import { formatRubles } from '../../../kernel/money.ts';

export type DigestEntry = {
  readonly title: string;
  readonly nmck: Kopecks | undefined;
  readonly deadline: Date | undefined;
  readonly score: number;
  readonly reasons: readonly string[];
  readonly url: string;
};

export const telegramMessageLimit = 4096;

const moscowOffsetMs = 3 * 3_600_000;

const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const twoDigits = (value: number): string => String(value).padStart(2, '0');

export const formatMoscowTime = (moment: Date): string => {
  const shifted = new Date(moment.getTime() + moscowOffsetMs);
  const day = twoDigits(shifted.getUTCDate());
  const month = twoDigits(shifted.getUTCMonth() + 1);
  const hours = twoDigits(shifted.getUTCHours());
  const minutes = twoDigits(shifted.getUTCMinutes());
  return `${day}.${month}.${shifted.getUTCFullYear()} ${hours}:${minutes} МСК`;
};

const truncate = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, Math.max(limit - 1, 0))}…`;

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

const packMessages = (
  blocks: readonly string[],
  header: string,
  limit: number,
): readonly string[] => {
  const messages: string[] = [];
  let current = header;
  for (const block of blocks) {
    const candidate = `${current}\n\n${block}`;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      messages.push(current);
      current = truncate(block, limit);
    }
  }
  return [...messages, current];
};

export const buildDigest = (
  entries: readonly DigestEntry[],
  limit = telegramMessageLimit,
): readonly string[] => {
  if (entries.length === 0) {
    return [];
  }
  const ranked = [...entries].sort((left, right) => right.score - left.score);
  const header = `<b>Подходящие закупки: ${ranked.length}</b>`;
  return packMessages(
    ranked.map((entry, index) => renderEntry(entry, index + 1)),
    header,
    limit,
  );
};
