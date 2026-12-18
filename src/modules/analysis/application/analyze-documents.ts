import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { BudgetExceeded, CostBudget } from '../domain/cost-budget.ts';
import { authorizeSpend, recordSpend } from '../domain/cost-budget.ts';
import type { QuoteOptions } from '../domain/quote-verification.ts';
import type { PageLookup, VerificationReport } from '../domain/verify-analysis.ts';
import { verifyAnalysis } from '../domain/verify-analysis.ts';
import type { AnalysisModel, AnalysisModelError, DocumentPage, ModelUsage } from './ports.ts';

export type AnalysisLimits = {
  readonly maxCostPerTenderMicros: number;
  readonly maxInputChars: number;
  readonly quote: QuoteOptions;
};

export type AnalysisFailure =
  | AnalysisModelError
  | BudgetExceeded
  | { readonly kind: 'analysis.no_documents' }
  | { readonly kind: 'analysis.too_large'; readonly chars: number; readonly limit: number }
  | {
      readonly kind: 'analysis.too_expensive';
      readonly estimateMicros: number;
      readonly limitMicros: number;
    };

export type AnalysisOutcome = {
  readonly report: VerificationReport;
  readonly usage: ModelUsage;
  readonly model: string;
  readonly dropped: number;
  readonly droppedMandatory: number;
};

export type AnalysisRun = {
  readonly result: Result<AnalysisOutcome, AnalysisFailure>;
  readonly budget: CostBudget;
};

export type AnalysisRequest = {
  readonly model: AnalysisModel;
  readonly pages: readonly DocumentPage[];
  readonly budget: CostBudget;
  readonly limits: AnalysisLimits;
  readonly signal: AbortSignal;
};

const pageLookup = (pages: readonly DocumentPage[]): PageLookup => {
  const byKey = new Map(pages.map((page) => [`${page.documentId}\u0000${page.page}`, page.text]));
  return (documentId, page) => byKey.get(`${documentId}\u0000${page}`);
};

export const analyzeDocuments = async (request: AnalysisRequest): Promise<AnalysisRun> => {
  const { model, pages, budget, limits, signal } = request;
  const refuse = (failure: AnalysisFailure): AnalysisRun => ({ result: err(failure), budget });
  if (pages.length === 0) {
    return refuse({ kind: 'analysis.no_documents' });
  }
  const chars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (chars > limits.maxInputChars) {
    return refuse({ kind: 'analysis.too_large', chars, limit: limits.maxInputChars });
  }
  const estimate = await model.estimateCostMicros(pages);
  if (!estimate.ok) {
    return refuse(estimate.error);
  }
  if (estimate.value > limits.maxCostPerTenderMicros) {
    return refuse({
      kind: 'analysis.too_expensive',
      estimateMicros: estimate.value,
      limitMicros: limits.maxCostPerTenderMicros,
    });
  }
  const authorized = authorizeSpend(budget, estimate.value);
  if (!authorized.ok) {
    return refuse(authorized.error);
  }
  const answer = await model.analyze(pages, signal);
  if (!answer.ok) {
    return refuse(answer.error);
  }
  const spent = recordSpend(budget, answer.value.usage.costMicros);
  const report = verifyAnalysis(answer.value.draft, pageLookup(pages), limits.quote);
  return {
    budget: spent,
    result: ok({
      report,
      usage: answer.value.usage,
      model: answer.value.model,
      dropped: answer.value.dropped,
      droppedMandatory: answer.value.droppedMandatory,
    }),
  };
};
