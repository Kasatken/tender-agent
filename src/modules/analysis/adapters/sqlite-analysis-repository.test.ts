import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import type { StoredAnalysis } from '../application/ports.ts';
import type { AnalysisDraft, Citation } from '../domain/analysis.ts';
import { verifyAnalysis } from '../domain/verify-analysis.ts';
import { analysisSchema, SqliteAnalysisRepository } from './sqlite-analysis-repository.ts';

const text = 'Участник обязан иметь лицензию ФСТЭК. Подача заявок до 20.01.2027 09:00 (МСК).';
const cite = (quote: string): Citation => ({ documentId: 'd', page: 1, quote });

const draft: AnalysisDraft = {
  requirements: [
    { category: 'license', statement: 'Лицензия', citation: cite('иметь лицензию ФСТЭК') },
    { category: 'other', statement: 'Выдумка', citation: cite('этого в документации нет') },
  ],
  documents: [],
  deadlines: [
    {
      kind: 'application_end',
      at: '2027-01-20T09:00:00+03:00',
      citation: cite('Подача заявок до 20.01.2027 09:00 (МСК)'),
    },
  ],
  securities: [
    {
      kind: 'application',
      amountKopecks: undefined,
      percent: 1.5,
      citation: cite('Участник обязан иметь'),
    },
  ],
  risks: [],
};

const byModel: StoredAnalysis = {
  report: verifyAnalysis(draft, () => text, { minChars: 10 }),
  malformedMandatory: 2,
  source: {
    kind: 'model',
    model: 'vendor/model',
    costMicros: 4_600,
    analyzedAt: new Date('2026-12-25T09:00:00Z'),
    fingerprint: 'prompt=1',
  },
};

const create = () => new SqliteAnalysisRepository(openDatabase(inMemoryDatabase, [analysisSchema]));

const content = { procurementId: '44-FZ:1', contentHash: 'v1' };

describe('sqlite analysis repository', () => {
  it('returns an analysis exactly as it was saved', async () => {
    const repository = create();
    assert.equal(byModel.report.stats.verified, 3);
    await repository.save(content, byModel);
    assert.deepEqual(await repository.find(content), byModel);
  });

  it('never applies an analysis to another version of the documentation', async () => {
    const repository = create();
    await repository.save(content, byModel);
    assert.equal(await repository.find({ ...content, contentHash: 'v2' }), undefined);
    assert.equal(await repository.find({ ...content, procurementId: '44-FZ:2' }), undefined);
  });

  it('keeps only the latest analysis of the same content', async () => {
    const repository = create();
    const demo: StoredAnalysis = { ...byModel, source: { kind: 'demo' } };
    await repository.save(content, demo);
    await repository.save(content, byModel);
    assert.deepEqual((await repository.find(content))?.source, byModel.source);
  });
});
