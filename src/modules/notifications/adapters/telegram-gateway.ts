import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type {
  ChatGateway,
  GatewayError,
  IncomingMessage,
  ReceivedBatch,
} from '../application/ports.ts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type TelegramGatewayOptions = {
  readonly fetch: FetchLike;
  readonly apiBase: string;
  readonly pollTimeoutSeconds: number;
  readonly requestTimeoutMs: number;
};

export const defaultTelegramOptions: TelegramGatewayOptions = {
  fetch: (url, init) => fetch(url, init),
  apiBase: 'https://api.telegram.org',
  pollTimeoutSeconds: 25,
  requestTimeoutMs: 10_000,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toMessage = (update: unknown): IncomingMessage | undefined => {
  if (!isRecord(update) || typeof update['update_id'] !== 'number') {
    return undefined;
  }
  const message = update['message'];
  const chat = isRecord(message) ? message['chat'] : undefined;
  const text = isRecord(message) ? message['text'] : undefined;
  return isRecord(chat) && typeof chat['id'] === 'number' && typeof text === 'string'
    ? { updateId: update['update_id'], chatId: chat['id'], text }
    : undefined;
};

const lastUpdateId = (updates: readonly unknown[]): number | undefined =>
  updates.reduce<number | undefined>((latest, update) => {
    const id =
      isRecord(update) && typeof update['update_id'] === 'number' ? update['update_id'] : undefined;
    return id !== undefined && (latest === undefined || id > latest) ? id : latest;
  }, undefined);

export class TelegramGateway implements ChatGateway {
  private readonly token: string;
  private readonly options: TelegramGatewayOptions;

  constructor(token: string, options: Partial<TelegramGatewayOptions> = {}) {
    this.token = token;
    this.options = { ...defaultTelegramOptions, ...options };
  }

  private redact(text: string): string {
    return this.token === '' ? text : text.replaceAll(this.token, '<redacted>');
  }

  private async call(
    method: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<Result<unknown, GatewayError>> {
    let response: Response;
    try {
      response = await this.options.fetch(`${this.options.apiBase}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      return err({
        kind: 'gateway.network',
        detail: this.redact(error instanceof Error ? error.message : String(error)),
      });
    }
    const payload: unknown = await response.json().catch(() => undefined);
    if (!isRecord(payload)) {
      return err({
        kind: 'gateway.rejected',
        status: response.status,
        description: 'non-JSON response',
      });
    }
    if (payload['ok'] === true) {
      return ok(payload['result']);
    }
    const parameters = payload['parameters'];
    const retryAfter = isRecord(parameters) ? parameters['retry_after'] : undefined;
    if (response.status === 429) {
      return err({
        kind: 'gateway.rate_limited',
        retryAfterSeconds: typeof retryAfter === 'number' ? retryAfter : 1,
      });
    }
    if (response.status === 401 || response.status === 404) {
      return err({ kind: 'gateway.unauthorized' });
    }
    const description =
      typeof payload['description'] === 'string' ? payload['description'] : 'unknown error';
    return err({
      kind: 'gateway.rejected',
      status: response.status,
      description: this.redact(description),
    });
  }

  async receive(
    offset: number | undefined,
    signal: AbortSignal,
  ): Promise<Result<ReceivedBatch, GatewayError>> {
    const timeout = AbortSignal.timeout(
      this.options.pollTimeoutSeconds * 1000 + this.options.requestTimeoutMs,
    );
    const result = await this.call(
      'getUpdates',
      { offset, timeout: this.options.pollTimeoutSeconds, allowed_updates: ['message'] },
      AbortSignal.any([signal, timeout]),
    );
    if (!result.ok) {
      return result;
    }
    const updates = Array.isArray(result.value) ? result.value : [];
    const last = lastUpdateId(updates);
    return ok({
      messages: updates
        .map(toMessage)
        .filter((message): message is IncomingMessage => message !== undefined),
      nextOffset: last === undefined ? undefined : last + 1,
    });
  }

  async send(chatId: number, html: string): Promise<Result<void, GatewayError>> {
    const result = await this.call(
      'sendMessage',
      {
        chat_id: chatId,
        text: html,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
      },
      AbortSignal.timeout(this.options.requestTimeoutMs),
    );
    return result.ok ? ok(undefined) : result;
  }
}
