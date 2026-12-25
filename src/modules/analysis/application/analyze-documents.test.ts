import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { AnalysisDraft } from '../domain/analysis.ts';
import type { AnalysisLimits } from './analyze-documents.ts';
import { analyzeDocuments } from './analyze-documents.ts';
import type {
  AnalysisModel,
  AnalysisModelError,
  DocumentPage,
  ModelAnswer,
  ModelCost,
  SpendLedger,
} from './ports.ts';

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

type Answer = Result<ModelAnswer, AnalysisModelError>;

const goodAnswer: Answer = ok({
  draft,
  dropped: 0,
  droppedMandatory: 0,
  usage: { inputTokens: 100, outputTokens: 50 },
  model: 'vendor/model',
});

const fakeModel = (
  estimate: number,
  answer: Answer = goodAnswer,
  cost: ModelCost = { kind: 'billed', micros: 1_234 },
): FakeModel => {
  const model: FakeModel = {
    name: 'vendor/model',
    calls: 0,
    estimateCostMicros: async () => ok(estimate),
    analyze: async () => {
      model.calls += 1;
      return { answer, cost };
    },
  };
  return model;
};

type FakeLedger = SpendLedger & { readonly entries: { purpose: string; micros: number }[] };

const fakeLedger = (remainingMicros = 1_000_000): FakeLedger => {
  const entries: { purpose: string; micros: number }[] = [];
  return {
    entries,
    reserve: async (purpose, micros) =>
      micros > remainingMicros
        ? err({ kind: 'budget.exceeded', remainingMicros, requestedMicros: micros })
        : ok({ id: entries.push({ purpose, micros }) - 1 }),
    settle: async ({ id }, micros) => {
      entries[id] = { purpose: entries[id]?.purpose ?? '', micros };
    },
  };
};

const run = (model: AnalysisModel, ledger = fakeLedger(), input = pages) =>
  analyzeDocuments({
    purpose: '44-FZ:1',
    model,
    pages: input,
    ledger,
    limits,
    signal: new AbortController().signal,
  });

const failureOf = async (outcome: ReturnType<typeof run>): Promise<string | undefined> => {
  const result = await outcome;
  return result.ok ? undefined : result.error.kind;
};

describe('analyze documents', () => {
  it('verifies every quote the model returns and books the real cost', async () => {
    const ledger = fakeLedger();
    const outcome = await run(fakeModel(5_000), ledger);
    assert.ok(outcome.ok);
    const { report, costMicros } = outcome.value;
    assert.equal(report.analysis.requirements.length, 1);
    assert.equal(report.rejected.length, 1);
    assert.equal(report.rejected[0]?.mandatory, true);
    assert.equal(costMicros, 1_234);
    assert.deepEqual(ledger.entries, [{ purpose: '44-FZ:1', micros: 1_234 }]);
  });

  it('never calls the model when the estimate breaks a limit', async () => {
    const ledger = fakeLedger(1_000);
    const pricey = fakeModel(200_000);
    assert.equal(await failureOf(run(pricey, ledger)), 'analysis.too_expensive');
    const broke = fakeModel(5_000);
    assert.equal(await failureOf(run(broke, ledger)), 'budget.exceeded');
    const huge = fakeModel(5_000);
    const longPage = [{ ...pages[0]!, text: 'я'.repeat(10_001) }];
    assert.equal(await failureOf(run(huge, ledger, longPage)), 'analysis.too_large');
    assert.equal(await failureOf(run(fakeModel(0), ledger, [])), 'analysis.no_documents');
    assert.equal(pricey.calls + broke.calls + huge.calls, 0);
    assert.deepEqual(ledger.entries, []);
  });

  it('books failed calls: the bill, nothing, or the estimate if nobody knows', async () => {
    const truncated: Answer = err({ kind: 'model.truncated' });
    const cases: [ModelCost, number][] = [
      [{ kind: 'billed', micros: 4_200 }, 4_200],
      [{ kind: 'not_billed' }, 0],
      [{ kind: 'unknown' }, 5_000],
    ];
    for (const [cost, booked] of cases) {
      const ledger = fakeLedger();
      const model = fakeModel(5_000, truncated, cost);
      assert.equal(await failureOf(run(model, ledger)), 'model.truncated');
      assert.equal(ledger.entries[0]?.micros, booked, cost.kind);
    }
  });
});
