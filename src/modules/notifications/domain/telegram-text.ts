export const telegramMessageLimit = 4096;

export type PackedMessage = { readonly text: string; readonly blocks: number };

export const escapeHtml = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export const truncate = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, Math.max(limit - 1, 0))}…`;

export const packBlocks = (
  header: string,
  blocks: readonly string[],
  limit = telegramMessageLimit,
): readonly PackedMessage[] => {
  const messages: PackedMessage[] = [];
  let current: PackedMessage = { text: header, blocks: 0 };
  for (const block of blocks) {
    const candidate = `${current.text}\n\n${block}`;
    if (candidate.length <= limit) {
      current = { text: candidate, blocks: current.blocks + 1 };
    } else {
      messages.push(current);
      current = { text: truncate(block, limit), blocks: 1 };
    }
  }
  return [...messages, current];
};
