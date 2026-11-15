import type { Result } from '../../../kernel/result.ts';
import type { DigestEntry } from '../domain/digest.ts';
import type { ReminderTarget } from '../domain/reminders.ts';

export type IncomingMessage = {
  readonly updateId: number;
  readonly chatId: number;
  readonly text: string;
};

export type GatewayError =
  | { readonly kind: 'gateway.network'; readonly detail: string }
  | { readonly kind: 'gateway.rate_limited'; readonly retryAfterSeconds: number }
  | { readonly kind: 'gateway.unauthorized' }
  | { readonly kind: 'gateway.rejected'; readonly status: number; readonly description: string };

export type ReceivedBatch = {
  readonly messages: readonly IncomingMessage[];
  readonly nextOffset: number | undefined;
};

export interface ChatGateway {
  receive(
    offset: number | undefined,
    signal: AbortSignal,
  ): Promise<Result<ReceivedBatch, GatewayError>>;
  send(chatId: number, html: string): Promise<Result<void, GatewayError>>;
}

export interface BotQueries {
  digest(): Promise<readonly DigestEntry[]>;
  upcomingDeadlines(): Promise<readonly ReminderTarget[]>;
}

export interface ReminderLog {
  sentKeys(recipientId: string): Promise<ReadonlySet<string>>;
  markSent(recipientId: string, keys: readonly string[]): Promise<void>;
}

export type Sleep = (milliseconds: number, signal: AbortSignal) => Promise<void>;

export type Logger = {
  info(event: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(event: string, fields?: Readonly<Record<string, unknown>>): void;
  error(event: string, fields?: Readonly<Record<string, unknown>>): void;
};
