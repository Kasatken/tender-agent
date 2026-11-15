import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export type LabeledSpan = {
  readonly documentId: string;
  readonly page: number;
  readonly start: number;
  readonly end: number;
};

export type EvalCase = {
  readonly tenderId: string;
  readonly gold: readonly LabeledSpan[];
  readonly predicted: readonly LabeledSpan[];
  readonly citationsTotal: number;
  readonly citationsVerified: number;
};

export type EvalMetrics = {
  readonly cases: number;
  readonly precision: number;
  readonly recall: number;
  readonly citationVerifiedRate: number;
};

export type EvalThresholds = {
  readonly minCases: number;
  readonly minPrecision: number;
  readonly minRecall: number;
  readonly minCitationVerifiedRate: number;
};

export type ThresholdFailure = {
  readonly metric: keyof EvalMetrics;
  readonly actual: number;
  readonly required: number;
};

export const spanOverlapRatio = (a: LabeledSpan, b: LabeledSpan): number => {
  if (a.documentId !== b.documentId || a.page !== b.page) {
    return 0;
  }
  const intersection = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  const union = Math.max(a.end, b.end) - Math.min(a.start, b.start);
  return union === 0 ? 0 : intersection / union;
};

export const countMatches = (
  predicted: readonly LabeledSpan[],
  gold: readonly LabeledSpan[],
  minOverlap: number,
): number => {
  const unused = new Set(gold.map((_, index) => index));
  let matches = 0;
  for (const candidate of predicted) {
    const best = [...unused]
      .map((index) => ({ index, overlap: spanOverlapRatio(candidate, gold[index] ?? candidate) }))
      .filter((entry) => entry.overlap >= minOverlap)
      .sort((left, right) => right.overlap - left.overlap)[0];
    if (best !== undefined) {
      unused.delete(best.index);
      matches += 1;
    }
  }
  return matches;
};

const ratio = (numerator: number, denominator: number): number =>
  denominator === 0 ? 1 : numerator / denominator;

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

export const evaluate = (cases: readonly EvalCase[], minOverlap: number): EvalMetrics => {
  const matched = sum(cases.map((item) => countMatches(item.predicted, item.gold, minOverlap)));
  return {
    cases: cases.length,
    precision: ratio(matched, sum(cases.map((item) => item.predicted.length))),
    recall: ratio(matched, sum(cases.map((item) => item.gold.length))),
    citationVerifiedRate: ratio(
      sum(cases.map((item) => item.citationsVerified)),
      sum(cases.map((item) => item.citationsTotal)),
    ),
  };
};

export const checkThresholds = (
  metrics: EvalMetrics,
  thresholds: EvalThresholds,
): Result<EvalMetrics, readonly ThresholdFailure[]> => {
  const checks: readonly ThresholdFailure[] = [
    { metric: 'cases', actual: metrics.cases, required: thresholds.minCases },
    { metric: 'precision', actual: metrics.precision, required: thresholds.minPrecision },
    { metric: 'recall', actual: metrics.recall, required: thresholds.minRecall },
    {
      metric: 'citationVerifiedRate',
      actual: metrics.citationVerifiedRate,
      required: thresholds.minCitationVerifiedRate,
    },
  ];
  const failures = checks.filter((check) => check.actual < check.required);
  return failures.length > 0 ? err(failures) : ok(metrics);
};
