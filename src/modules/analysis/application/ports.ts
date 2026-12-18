import type { Result } from '../../../kernel/result.ts';
import type { AnalysisDraft } from '../domain/analysis.ts';

export type DocumentPage = {
  readonly documentId: string;
  readonly documentName: string;
  readonly page: number;
  readonly text: string;
};

export type ModelUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number;
};

export type ModelAnswer = {
  readonly draft: AnalysisDraft;
  readonly dropped: number;
  readonly droppedMandatory: number;
  readonly usage: ModelUsage;
  readonly model: string;
};

export type AnalysisModelError =
  | { readonly kind: 'model.unauthorized' }
  | { readonly kind: 'model.no_credits' }
  | { readonly kind: 'model.forbidden'; readonly detail: string }
  | { readonly kind: 'model.rate_limited'; readonly retryAfterSeconds: number | undefined }
  | { readonly kind: 'model.unavailable'; readonly detail: string }
  | { readonly kind: 'model.unknown_model'; readonly model: string }
  | { readonly kind: 'model.unsupported'; readonly detail: string }
  | { readonly kind: 'model.rejected'; readonly status: number; readonly detail: string }
  | { readonly kind: 'model.truncated' }
  | { readonly kind: 'model.refused' }
  | { readonly kind: 'model.bad_answer'; readonly detail: string }
  | { readonly kind: 'model.network'; readonly detail: string };

export interface AnalysisModel {
  readonly name: string;
  estimateCostMicros(pages: readonly DocumentPage[]): Promise<Result<number, AnalysisModelError>>;
  analyze(
    pages: readonly DocumentPage[],
    signal: AbortSignal,
  ): Promise<Result<ModelAnswer, AnalysisModelError>>;
}
