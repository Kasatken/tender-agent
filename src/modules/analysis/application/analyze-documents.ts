import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { BudgetExceeded } from '../domain/cost-budget.ts';
import type { QuoteOptions } from '../domain/quote-verification.ts';
import type { PageLookup, VerificationReport } from '../domain/verify-analysis.ts';
import { verifyAnalysis } from '../domain/verify-analysis.ts';
import type {
  AnalysisModel,
  AnalysisModelError,
  DocumentPage,
  ModelCost,
  ModelUsage,
  SpendLedger,
} from './ports.ts';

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
  readonly costMicros: number;
  readonly model: string;
  readonly dropped: number;
  readonly droppedMandatory: number;
};

export type AnalysisRequest = {
  readonly purpose: string;
  readonly model: AnalysisModel;
  readonly pages: readonly DocumentPage[];
  readonly ledger: SpendLedger;
  readonly limits: AnalysisLimits;
  readonly signal: AbortSignal;
};

const pageLookup = (pages: readonly DocumentPage[]): PageLookup => {
  const byKey = new Map(pages.map((page) => [`${page.documentId}\u0000${page.page}`, page.text]));
  return (documentId, page) => byKey.get(`${documentId}\u0000${page}`);
};

const chargedMicros = (cost: ModelCost, estimateMicros: number): number => {
  switch (cost.kind) {
    case 'not_billed':
      return 0;
    case 'billed':
      return cost.micros;
    case 'unknown':
      return estimateMicros;
  }
};

export const analyzeDocuments = async (
  request: AnalysisRequest,
): Promise<Result<AnalysisOutcome, AnalysisFailure>> => {
  const { purpose, model, pages, ledger, limits, signal } = request;
  if (pages.length === 0) {
    return err({ kind: 'analysis.no_documents' });
  }
  const chars = pages.reduce((sum, page) => sum + page.text.length, 0);
  if (chars > limits.maxInputChars) {
    return err({ kind: 'analysis.too_large', chars, limit: limits.maxInputChars });
  }
  const estimate = await model.estimateCostMicros(pages);
  if (!estimate.ok) {
    return estimate;
  }
  if (estimate.value > limits.maxCostPerTenderMicros) {
    return err({
      kind: 'analysis.too_expensive',
      estimateMicros: estimate.value,
      limitMicros: limits.maxCostPerTenderMicros,
    });
  }
  const reservation = await ledger.reserve(purpose, estimate.value);
  if (!reservation.ok) {
    return reservation;
  }
  const { answer, cost } = await model.analyze(pages, signal);
  const costMicros = chargedMicros(cost, estimate.value);
  await ledger.settle(reservation.value, costMicros);
  if (!answer.ok) {
    return answer;
  }
  const { draft, usage, dropped, droppedMandatory } = answer.value;
  const report = verifyAnalysis(draft, pageLookup(pages), limits.quote);
  return ok({ report, usage, costMicros, model: answer.value.model, dropped, droppedMandatory });
};
