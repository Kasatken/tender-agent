import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export type CostBudget = { readonly limitMicros: number; readonly spentMicros: number };

export type BudgetExceeded = {
  readonly kind: 'budget.exceeded';
  readonly remainingMicros: number;
  readonly requestedMicros: number;
};

export const remainingMicros = (budget: CostBudget): number =>
  Math.max(budget.limitMicros - budget.spentMicros, 0);

export const authorizeSpend = (
  budget: CostBudget,
  estimateMicros: number,
): Result<CostBudget, BudgetExceeded> =>
  estimateMicros <= remainingMicros(budget)
    ? ok(budget)
    : err({
        kind: 'budget.exceeded',
        remainingMicros: remainingMicros(budget),
        requestedMicros: estimateMicros,
      });

export const recordSpend = (budget: CostBudget, actualMicros: number): CostBudget => ({
  ...budget,
  spentMicros: budget.spentMicros + Math.max(actualMicros, 0),
});

export type CacheKeyParts = {
  readonly promptVersion: string;
  readonly schemaVersion: string;
  readonly model: string;
  readonly contentHashes: readonly string[];
};

export const cacheKeyMaterial = (parts: CacheKeyParts): string =>
  [
    `prompt=${parts.promptVersion}`,
    `schema=${parts.schemaVersion}`,
    `model=${parts.model}`,
    `content=${[...new Set(parts.contentHashes)].sort().join(',')}`,
  ].join('\n');
