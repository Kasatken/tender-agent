import type { Result } from '../kernel/result.ts';
import { err, ok } from '../kernel/result.ts';

export type TelegramConfig = {
  readonly token: string;
  readonly allowedChatIds: ReadonlySet<number>;
};

export type AppConfig = {
  readonly host: string;
  readonly port: number;
  readonly publicUrl: string;
  readonly dataDir: string | undefined;
  readonly tenantId: string;
  readonly telegram: TelegramConfig | undefined;
  readonly reminderOffsetsHours: readonly number[];
  readonly reminderIntervalMs: number;
};

const loopbackHosts: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '::1']);

type Env = Readonly<Record<string, string | undefined>>;

const integerIn = (
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number | undefined => {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined;
};

const listOfIntegers = (raw: string | undefined): readonly number[] | undefined => {
  if (raw === undefined || raw.trim() === '') {
    return [];
  }
  const values = raw.split(',').map((item) => Number(item.trim()));
  return values.every((value) => Number.isSafeInteger(value)) ? values : undefined;
};

const blankToUndefined = (raw: string | undefined): string | undefined =>
  raw === undefined || raw.trim() === '' ? undefined : raw.trim();

export const parseConfig = (env: Env): Result<AppConfig, readonly string[]> => {
  const errors: string[] = [];
  const port = integerIn(env['PORT'], 8080, 0, 65_535);
  if (port === undefined) {
    errors.push('PORT must be an integer between 0 and 65535');
  }
  const intervalMinutes = integerIn(env['REMINDER_INTERVAL_MINUTES'], 15, 1, 1440);
  if (intervalMinutes === undefined) {
    errors.push('REMINDER_INTERVAL_MINUTES must be an integer between 1 and 1440');
  }
  const offsets = listOfIntegers(env['REMINDER_OFFSETS_HOURS'] ?? '72,24,3');
  if (offsets === undefined || offsets.length === 0 || offsets.some((value) => value <= 0)) {
    errors.push('REMINDER_OFFSETS_HOURS must be a comma-separated list of positive integers');
  }
  const chatIds = listOfIntegers(env['TELEGRAM_ALLOWED_CHAT_IDS']);
  if (chatIds === undefined) {
    errors.push('TELEGRAM_ALLOWED_CHAT_IDS must be a comma-separated list of chat ids');
  }
  const token = blankToUndefined(env['TELEGRAM_BOT_TOKEN']);
  if (token !== undefined && !/^\d+:[\w-]{20,}$/.test(token)) {
    errors.push('TELEGRAM_BOT_TOKEN does not look like a bot token');
  }
  const host = blankToUndefined(env['HOST']) ?? '127.0.0.1';
  if (!loopbackHosts.has(host) && env['ALLOW_NETWORK_ACCESS'] !== 'true') {
    errors.push(
      'HOST opens the server to the network without authentication; ' +
        'set ALLOW_NETWORK_ACCESS=true only behind a proxy that checks users',
    );
  }
  const publicUrl =
    blankToUndefined(env['PUBLIC_URL']) ??
    `http://${host === '0.0.0.0' ? 'localhost' : host}:${port ?? 8080}`;
  if (!URL.canParse(publicUrl)) {
    errors.push('PUBLIC_URL must be an absolute URL');
  }
  if (
    errors.length > 0 ||
    port === undefined ||
    intervalMinutes === undefined ||
    offsets === undefined ||
    chatIds === undefined
  ) {
    return err(errors);
  }
  return ok({
    host,
    port,
    publicUrl,
    dataDir: blankToUndefined(env['DATA_DIR']),
    tenantId: blankToUndefined(env['TENANT_ID']) ?? 'demo',
    telegram: token === undefined ? undefined : { token, allowedChatIds: new Set(chatIds) },
    reminderOffsetsHours: [...new Set(offsets)].sort((left, right) => right - left),
    reminderIntervalMs: intervalMinutes * 60_000,
  });
};
