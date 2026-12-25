import type { Logger } from '../../../kernel/runtime.ts';
import { renderNewTenders } from '../domain/new-tenders.ts';
import type { ChatGateway, JournalPositions, NewTenderQueries } from './ports.ts';

export type NewTendersJobDeps = {
  readonly gateway: ChatGateway;
  readonly queries: NewTenderQueries;
  readonly positions: JournalPositions;
  readonly logger: Logger;
  readonly chatIds: readonly number[];
};

export type NewTendersTickSummary = { readonly sent: number; readonly failed: number };

type Outcome = 'sent' | 'failed' | 'nothing_to_send';

const maxEntriesPerMessage = 10;

const notifyChat = async (
  { gateway, queries, positions, logger }: NewTendersJobDeps,
  chatId: number,
): Promise<Outcome> => {
  const recipientId = String(chatId);
  const position = await positions.find(recipientId);
  const { entries, total, revision } = await queries.newTenders(position, maxEntriesPerMessage);
  if (total > 0) {
    const result = await gateway.send(chatId, renderNewTenders(entries, total));
    if (!result.ok) {
      logger.warn('new_tenders.send_failed', { kind: result.error.kind, chatId });
      return 'failed';
    }
  }
  if (revision !== position) {
    await positions.save(recipientId, revision);
  }
  return total > 0 ? 'sent' : 'nothing_to_send';
};

export const runNewTendersTick = async (
  deps: NewTendersJobDeps,
): Promise<NewTendersTickSummary> => {
  const outcomes: Outcome[] = [];
  for (const chatId of deps.chatIds) {
    outcomes.push(await notifyChat(deps, chatId));
  }
  const count = (outcome: Outcome): number => outcomes.filter((item) => item === outcome).length;
  return { sent: count('sent'), failed: count('failed') };
};
