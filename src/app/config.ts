import type { Result } from '../kernel/result.ts';
import { err, ok } from '../kernel/result.ts';

export type TelegramConfig = {
  readonly token: string;
  readonly allowedChatIds: ReadonlySet<number>;
};

export type OpenRouterConfig = {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly zeroDataRetention: boolean;
  readonly maxOutputTokens: number;
  readonly maxCostPerTenderMicros: number;
  readonly maxCostTotalMicros: number;
};

export type AppConfig = {
  readonly host: string;
  readonly port: number;
  readonly publicUrl: string;
  readonly dataDir: string | undefined;
  readonly tenantId: string;
  readonly telegram: TelegramConfig | undefined;
  readonly openRouter: OpenRouterConfig | undefined;
  readonly reminderOffsetsHours: readonly number[];
  readonly reminderIntervalMs: number;
  readonly newTendersEnabled: boolean;
  readonly newTendersIntervalMs: number;
  readonly ingestIntervalMs: number;
  readonly demoTenders: number;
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

const flag = (raw: string | undefined, fallback: boolean): boolean | undefined => {
  const value = blankToUndefined(raw) ?? String(fallback);
  return value === 'true' || value === 'false' ? value === 'true' : undefined;
};

const listOfIntegers = (raw: string | undefined): readonly number[] | undefined => {
  if (raw === undefined || raw.trim() === '') {
    return [];
  }
  const values = raw.split(',').map((item) => Number(item.trim()));
  return values.every((value) => Number.isSafeInteger(value)) ? values : undefined;
};

const usdToMicros = (raw: string | undefined, fallback: number): number | undefined => {
  if (raw === undefined || raw.trim() === '') {
    return Math.round(fallback * 1_000_000);
  }
  const value = Number(raw.replace(',', '.'));
  return Number.isFinite(value) && value > 0 && value <= 1000
    ? Math.round(value * 1_000_000)
    : undefined;
};

const isLoopbackUrl = (url: URL): boolean =>
  ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

const parseOpenRouter = (env: Env, errors: string[]): OpenRouterConfig | undefined => {
  const apiKey = blankToUndefined(env['OPENROUTER_API_KEY']);
  if (apiKey === undefined) {
    return undefined;
  }
  const failed = errors.length;
  if (!/^sk-or-[\w-]{20,}$/.test(apiKey)) {
    errors.push('OPENROUTER_API_KEY does not look like an OpenRouter key');
  }
  const model = blankToUndefined(env['OPENROUTER_MODEL']);
  if (model === undefined || !/^[\w.-]+\/[\w.:-]+$/.test(model)) {
    errors.push('OPENROUTER_MODEL must name a model, for example anthropic/claude-sonnet-4.5');
  }
  const baseUrl = (
    blankToUndefined(env['OPENROUTER_BASE_URL']) ?? 'https://openrouter.ai/api/v1'
  ).replace(/\/+$/, '');
  const parsedBase = URL.parse(baseUrl);
  if (parsedBase === null || (parsedBase.protocol !== 'https:' && !isLoopbackUrl(parsedBase))) {
    errors.push('OPENROUTER_BASE_URL must be an https URL');
  }
  const maxOutputTokens = integerIn(env['OPENROUTER_MAX_OUTPUT_TOKENS'], 8000, 512, 64_000);
  const perTender = usdToMicros(env['OPENROUTER_MAX_COST_PER_TENDER_USD'], 0.1);
  const total = usdToMicros(env['OPENROUTER_MAX_COST_TOTAL_USD'], 2);
  if (maxOutputTokens === undefined) {
    errors.push('OPENROUTER_MAX_OUTPUT_TOKENS must be an integer between 512 and 64000');
  }
  if (perTender === undefined || total === undefined) {
    errors.push('OPENROUTER_MAX_COST_*_USD must be positive amounts in US dollars');
  }
  if (
    errors.length > failed ||
    model === undefined ||
    maxOutputTokens === undefined ||
    perTender === undefined ||
    total === undefined
  ) {
    return undefined;
  }
  return {
    apiKey,
    model,
    baseUrl,
    zeroDataRetention: env['OPENROUTER_ZDR'] === 'true',
    maxOutputTokens,
    maxCostPerTenderMicros: perTender,
    maxCostTotalMicros: total,
  };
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
  const newTendersEnabled = flag(env['NEW_TENDERS_ENABLED'], true);
  if (newTendersEnabled === undefined) {
    errors.push('NEW_TENDERS_ENABLED must be true or false');
  }
  const newTendersMinutes = integerIn(env['NEW_TENDERS_INTERVAL_MINUTES'], 15, 1, 1440);
  if (newTendersMinutes === undefined) {
    errors.push('NEW_TENDERS_INTERVAL_MINUTES must be an integer between 1 and 1440');
  }
  const ingestMinutes = integerIn(env['INGEST_INTERVAL_MINUTES'], 30, 1, 1440);
  if (ingestMinutes === undefined) {
    errors.push('INGEST_INTERVAL_MINUTES must be an integer between 1 and 1440');
  }
  const demoTenders = integerIn(env['DEMO_TENDERS'], 10, 10, 200_000);
  if (demoTenders === undefined) {
    errors.push('DEMO_TENDERS must be an integer between 10 and 200000');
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
  const openRouter = parseOpenRouter(env, errors);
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
    newTendersEnabled === undefined ||
    newTendersMinutes === undefined ||
    ingestMinutes === undefined ||
    demoTenders === undefined ||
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
    openRouter,
    reminderOffsetsHours: [...new Set(offsets)].sort((left, right) => right - left),
    reminderIntervalMs: intervalMinutes * 60_000,
    newTendersEnabled,
    newTendersIntervalMs: newTendersMinutes * 60_000,
    ingestIntervalMs: ingestMinutes * 60_000,
    demoTenders,
  });
};
