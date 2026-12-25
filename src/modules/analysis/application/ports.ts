import type { Result } from '../../../kernel/result.ts';
import type { AnalysisDraft } from '../domain/analysis.ts';
import type { BudgetExceeded } from '../domain/cost-budget.ts';
import type { VerificationReport } from '../domain/verify-analysis.ts';

export type DocumentPage = {
  readonly documentId: string;
  readonly documentName: string;
  readonly page: number;
  readonly text: string;
};

export type ModelUsage = { readonly inputTokens: number; readonly outputTokens: number };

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

export type ModelCost =
  | { readonly kind: 'not_billed' }
  | { readonly kind: 'billed'; readonly micros: number }
  | { readonly kind: 'unknown' };

export type ModelReply = {
  readonly answer: Result<ModelAnswer, AnalysisModelError>;
  readonly cost: ModelCost;
};

export interface AnalysisModel {
  readonly name: string;
  estimateCostMicros(pages: readonly DocumentPage[]): Promise<Result<number, AnalysisModelError>>;
  analyze(pages: readonly DocumentPage[], signal: AbortSignal): Promise<ModelReply>;
}

export type SpendReservation = { readonly id: number };

export interface SpendLedger {
  reserve(
    purpose: string,
    estimateMicros: number,
  ): Promise<Result<SpendReservation, BudgetExceeded>>;
  settle(reservation: SpendReservation, actualMicros: number): Promise<void>;
}

export type AnalysisSource =
  | { readonly kind: 'demo' }
  | {
      readonly kind: 'model';
      readonly model: string;
      readonly costMicros: number;
      readonly analyzedAt: Date;
      readonly fingerprint: string;
    };

export type StoredAnalysis = {
  readonly report: VerificationReport;
  readonly malformedMandatory: number;
  readonly source: AnalysisSource;
};

export type AnalyzedContent = { readonly procurementId: string; readonly contentHash: string };

export interface AnalysisRepository {
  find(content: AnalyzedContent): Promise<StoredAnalysis | undefined>;
  save(content: AnalyzedContent, analysis: StoredAnalysis): Promise<void>;
}
