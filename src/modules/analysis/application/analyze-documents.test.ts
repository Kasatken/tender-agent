import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { AnalysisDraft } from '../domain/analysis.ts';
import type { AnalysisLimits } from './analyze-documents.ts';
import { analyzeDocuments } from './analyze-documents.ts';
import type { AnalysisModel, AnalysisModelError, DocumentPage, ModelAnswer } from './ports.ts';

const pages: DocumentPage[] = [
  {
    documentId: 'doc-1',
    documentName: 'Извещение',
    page: 1,
    text: 'Участник должен иметь действующую лицензию ФСТЭК России.\nСрок подачи заявок истекает.',
  },
];

const draft: AnalysisDraft = {
  requirements: [
    {
      category: 'license',
      statement: 'Лицензия ФСТЭК',
      citation: { documentId: 'doc-1', page: 1, quote: 'действующую лицензию ФСТЭК России' },
    },
    {
      category: 'sro_membership',
      statement: 'Выдуманное членство в СРО',
      citation: { documentId: 'doc-1', page: 1, quote: 'участник является членом СРО строителей' },
    },
  ],
  documents: [],
  deadlines: [],
  securities: [],
  risks: [],
};

const limits: AnalysisLimits = {
  maxCostPerTenderMicros: 100_000,
  maxInputChars: 10_000,
  quote: { minChars: 20 },
};

type FakeModel = AnalysisModel & { calls: number };

const fakeModel = (
  estimate: number,
  answer: Result<ModelAnswer, AnalysisModelError> = ok({
    draft,
    dropped: 0,
    droppedMandatory: 0,
    usage: { inputTokens: 100, outputTokens: 50, costMicros: 1_234 },
    model: 'vendor/model',
  }),
): FakeModel => {
  const model: FakeModel = {
    name: 'vendor/model',
    calls: 0,
    estimateCostMicros: async () => ok(estimate),
    analyze: async () => {
      model.calls += 1;
      return answer;
    },
  };
  return model;
};

const run = (model: AnalysisModel, budgetLeft = 1_000_000, input = pages) =>
  analyzeDocuments({
    model,
    pages: input,
    budget: { limitMicros: budgetLeft, spentMicros: 0 },
    limits,
    signal: new AbortController().signal,
  });

describe('analyze documents', () => {
  it('verifies every quote the model returns and books the real cost', async () => {
    const outcome = await run(fakeModel(5_000));
    assert.ok(outcome.result.ok);
    const { report, usage } = outcome.result.value;
    assert.equal(report.analysis.requirements.length, 1);
    assert.equal(report.rejected.length, 1);
    assert.equal(report.rejected[0]?.mandatory, true);
    assert.equal(usage.costMicros, 1_234);
    assert.equal(outcome.budget.spentMicros, 1_234);
  });

  it('never calls the model when the estimate breaks a limit', async () => {
    const pricey = fakeModel(200_000);
    const tooExpensive = await run(pricey);
    assert.equal(
      tooExpensive.result.ok ? '' : tooExpensive.result.error.kind,
      'analysis.too_expensive',
    );

    const broke = fakeModel(5_000);
    const overBudget = await run(broke, 1_000);
    assert.equal(overBudget.result.ok ? '' : overBudget.result.error.kind, 'budget.exceeded');

    const huge = fakeModel(5_000);
    const tooLarge = await run(huge, 1_000_000, [{ ...pages[0]!, text: 'я'.repeat(10_001) }]);
    assert.equal(tooLarge.result.ok ? '' : tooLarge.result.error.kind, 'analysis.too_large');

    const empty = await run(fakeModel(0), 1_000_000, []);
    assert.equal(empty.result.ok ? '' : empty.result.error.kind, 'analysis.no_documents');
    assert.equal(pricey.calls + broke.calls + huge.calls, 0);
  });

  it('passes model failures through without spending the budget', async () => {
    const outcome = await run(fakeModel(5_000, err({ kind: 'model.no_credits' })));
    assert.equal(outcome.result.ok ? '' : outcome.result.error.kind, 'model.no_credits');
    assert.equal(outcome.budget.spentMicros, 0);
  });
});
