import type { DigestEntry } from './digest.ts';
import { renderEntry } from './digest.ts';
import { packBlocks, telegramMessageLimit } from './telegram-text.ts';

const restLine = (count: number): string => `\n\nЕщё новых закупок: ${count}. Подборка: /digest`;

export const renderNewTenders = (
  entries: readonly DigestEntry[],
  total: number,
  limit = telegramMessageLimit,
): string => {
  const header = `<b>Новые подходящие закупки: ${total}</b>`;
  const blocks = entries.map((entry, index) => renderEntry(entry, index + 1));
  const [first] = packBlocks(header, blocks, limit - restLine(total).length);
  const text = first?.text ?? header;
  const hidden = total - (first?.blocks ?? 0);
  return hidden === 0 ? text : `${text}${restLine(hidden)}`;
};
