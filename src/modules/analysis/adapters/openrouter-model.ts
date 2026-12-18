import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import { analysisSystemPrompt, analysisUserPrompt } from '../application/analysis-prompt.ts';
import type {
  AnalysisModel,
  AnalysisModelError,
  DocumentPage,
  ModelAnswer,
} from '../application/ports.ts';
import { analysisDraftJsonSchema, parseAnalysisDraft } from '../domain/draft-schema.ts';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type OpenRouterOptions = {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
  readonly zeroDataRetention: boolean;
  readonly maxOutputTokens: number;
  readonly requestTimeoutMs: number;
  readonly fetch: FetchLike;
};

type Pricing = { readonly promptMicros: number; readonly completionMicros: number };

type Raw = Record<string, unknown>;

const charsPerTokenEstimate = 2;
const pricingTtlMs = 3_600_000;
const catalogTimeoutMs = 15_000;
const microsPerCredit = 1_000_000;

const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const perTokenMicros = (value: unknown): number | undefined => {
  const price = typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(price) && price >= 0 ? price * microsPerCredit : undefined;
};

const stripCodeFence = (text: string): string => {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/u.exec(text.trim());
  return fenced?.[1] ?? text;
};

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export class OpenRouterModel implements AnalysisModel {
  readonly name: string;
  private readonly options: OpenRouterOptions;
  private pricing: { readonly value: Pricing; readonly fetchedAt: number } | undefined;

  constructor(options: OpenRouterOptions) {
    this.options = options;
    this.name = options.model;
  }

  private redact(text: string): string {
    return text.replaceAll(this.options.apiKey, '<redacted>').slice(0, 500);
  }

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.options.apiKey}`,
      'content-type': 'application/json',
    };
  }

  private async loadPricing(): Promise<Result<Pricing, AnalysisModelError>> {
    if (this.pricing !== undefined && Date.now() - this.pricing.fetchedAt < pricingTtlMs) {
      return ok(this.pricing.value);
    }
    let payload: unknown;
    try {
      const response = await this.options.fetch(`${this.options.baseUrl}/models`, {
        method: 'GET',
        headers: this.headers(),
        signal: AbortSignal.timeout(catalogTimeoutMs),
      });
      payload = await response.json();
    } catch (error) {
      return err({ kind: 'model.network', detail: this.redact(String(error)) });
    }
    const models = isRecord(payload) && Array.isArray(payload['data']) ? payload['data'] : [];
    const entry = models.find(
      (model): model is Raw => isRecord(model) && model['id'] === this.options.model,
    );
    if (entry === undefined) {
      return err({ kind: 'model.unknown_model', model: this.options.model });
    }
    const parameters = Array.isArray(entry['supported_parameters'])
      ? entry['supported_parameters']
      : [];
    if (!parameters.includes('structured_outputs')) {
      return err({ kind: 'model.unsupported', detail: 'модель не поддерживает JSON-схему ответа' });
    }
    const pricing = isRecord(entry['pricing']) ? entry['pricing'] : {};
    const promptMicros = perTokenMicros(pricing['prompt']);
    const completionMicros = perTokenMicros(pricing['completion']);
    if (promptMicros === undefined || completionMicros === undefined) {
      return err({ kind: 'model.unsupported', detail: 'у модели нет фиксированной цены' });
    }
    const value = { promptMicros, completionMicros };
    this.pricing = { value, fetchedAt: Date.now() };
    return ok(value);
  }

  private promptChars(pages: readonly DocumentPage[]): number {
    return analysisSystemPrompt.length + analysisUserPrompt(pages).length;
  }

  async estimateCostMicros(
    pages: readonly DocumentPage[],
  ): Promise<Result<number, AnalysisModelError>> {
    const pricing = await this.loadPricing();
    if (!pricing.ok) {
      return pricing;
    }
    const inputTokens = Math.ceil(this.promptChars(pages) / charsPerTokenEstimate);
    return ok(
      Math.ceil(
        inputTokens * pricing.value.promptMicros +
          this.options.maxOutputTokens * pricing.value.completionMicros,
      ),
    );
  }

  private requestBody(pages: readonly DocumentPage[]): Raw {
    return {
      model: this.options.model,
      messages: [
        { role: 'system', content: analysisSystemPrompt },
        { role: 'user', content: analysisUserPrompt(pages) },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'tender_analysis', strict: true, schema: analysisDraftJsonSchema },
      },
      provider: {
        require_parameters: true,
        data_collection: 'deny',
        ...(this.options.zeroDataRetention ? { zdr: true } : {}),
      },
      temperature: 0,
      max_completion_tokens: this.options.maxOutputTokens,
    };
  }

  private failure(status: number, payload: unknown, retryAfter: string | null): AnalysisModelError {
    const error = isRecord(payload) && isRecord(payload['error']) ? payload['error'] : {};
    const detail = this.redact(typeof error['message'] === 'string' ? error['message'] : '');
    switch (status) {
      case 401:
        return { kind: 'model.unauthorized' };
      case 402:
        return { kind: 'model.no_credits' };
      case 403:
        return { kind: 'model.forbidden', detail };
      case 404:
        return { kind: 'model.unknown_model', model: this.options.model };
      case 408:
      case 502:
      case 503:
      case 524:
      case 529:
        return { kind: 'model.unavailable', detail };
      case 429: {
        const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
        return {
          kind: 'model.rate_limited',
          retryAfterSeconds: Number.isFinite(seconds) ? seconds : undefined,
        };
      }
      default:
        return { kind: 'model.rejected', status, detail };
    }
  }

  private readAnswer(
    payload: unknown,
    pricing: Pricing | undefined,
  ): Result<ModelAnswer, AnalysisModelError> {
    if (!isRecord(payload)) {
      return err({ kind: 'model.bad_answer', detail: 'ответ не JSON' });
    }
    const choice = Array.isArray(payload['choices']) ? payload['choices'][0] : undefined;
    const embedded = payload['error'] ?? (isRecord(choice) ? choice['error'] : undefined);
    if (embedded !== undefined) {
      const status = isRecord(embedded) ? numberOr(embedded['code'], 502) : 502;
      return err(this.failure(status, { error: embedded }, null));
    }
    if (!isRecord(choice) || !isRecord(choice['message'])) {
      return err({ kind: 'model.bad_answer', detail: 'в ответе нет сообщения' });
    }
    if (choice['finish_reason'] === 'length') {
      return err({ kind: 'model.truncated' });
    }
    if (choice['finish_reason'] === 'content_filter' || choice['message']['refusal']) {
      return err({ kind: 'model.refused' });
    }
    const content = choice['message']['content'];
    let raw: unknown;
    try {
      raw = JSON.parse(stripCodeFence(typeof content === 'string' ? content : ''));
    } catch {
      return err({ kind: 'model.bad_answer', detail: 'модель вернула не JSON' });
    }
    const parsed = parseAnalysisDraft(raw);
    if (parsed === undefined) {
      return err({ kind: 'model.bad_answer', detail: 'ответ не соответствует схеме' });
    }
    const usage = isRecord(payload['usage']) ? payload['usage'] : {};
    const inputTokens = numberOr(usage['prompt_tokens'], 0);
    const outputTokens = numberOr(usage['completion_tokens'], 0);
    const fallbackCost =
      pricing === undefined
        ? 0
        : inputTokens * pricing.promptMicros + outputTokens * pricing.completionMicros;
    const costMicros = Math.ceil(
      typeof usage['cost'] === 'number' ? usage['cost'] * microsPerCredit : fallbackCost,
    );
    return ok({
      ...parsed,
      usage: { inputTokens, outputTokens, costMicros },
      model: typeof payload['model'] === 'string' ? payload['model'] : this.options.model,
    });
  }

  async analyze(
    pages: readonly DocumentPage[],
    signal: AbortSignal,
  ): Promise<Result<ModelAnswer, AnalysisModelError>> {
    let response: Response;
    let payload: unknown;
    try {
      response = await this.options.fetch(`${this.options.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(this.requestBody(pages)),
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.options.requestTimeoutMs)]),
      });
      payload = await response.json().catch(() => undefined);
    } catch (error) {
      return err({ kind: 'model.network', detail: this.redact(String(error)) });
    }
    if (!response.ok) {
      return err(this.failure(response.status, payload, response.headers.get('retry-after')));
    }
    return this.readAnswer(payload, this.pricing?.value);
  }
}
