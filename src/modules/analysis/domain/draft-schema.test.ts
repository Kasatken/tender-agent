import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analysisDraftJsonSchema, parseAnalysisDraft } from './draft-schema.ts';

const citation = { documentId: 'doc-1', page: 2, quote: 'Участник должен иметь лицензию ФСТЭК' };

describe('analysis draft schema', () => {
  it('keeps well-formed items of every section', () => {
    const parsed = parseAnalysisDraft({
      requirements: [{ category: 'license', statement: ' Лицензия ФСТЭК ', citation }],
      documents: [{ name: 'Выписка из ЕГРЮЛ', mandatory: false, citation }],
      deadlines: [{ kind: 'application_end', at: '2026-11-20T09:00:00+03:00', citation }],
      securities: [{ kind: 'application', amountKopecks: null, percent: 1, citation }],
      risks: [{ code: 'short_deadline', statement: 'Мало времени', citation }],
    });
    assert.ok(parsed);
    assert.equal(parsed.dropped, 0);
    assert.equal(parsed.draft.requirements[0]?.statement, 'Лицензия ФСТЭК');
    assert.equal(parsed.draft.documents[0]?.mandatory, false);
    assert.equal(parsed.draft.securities[0]?.amountKopecks, undefined);
    assert.equal(parsed.draft.securities[0]?.percent, 1);
  });

  it('drops malformed items and counts the mandatory ones separately', () => {
    const parsed = parseAnalysisDraft({
      requirements: [
        { category: 'telepathy', statement: 'Неизвестная категория', citation },
        { category: 'license', statement: 'Нет цитаты' },
        { category: 'license', statement: 'Страница ноль', citation: { ...citation, page: 0 } },
      ],
      documents: 'не массив',
      deadlines: [],
      securities: [{ kind: 'contract', amountKopecks: -5, percent: null, citation }],
      risks: [{ code: 'short_deadline', statement: '', citation }],
    });
    assert.ok(parsed);
    assert.equal(parsed.dropped, 6);
    assert.equal(parsed.droppedMandatory, 4);
    assert.deepEqual(parsed.draft.requirements, []);
  });

  it('rejects an answer that is not an object', () => {
    assert.equal(parseAnalysisDraft([]), undefined);
    assert.equal(parseAnalysisDraft('{}'), undefined);
    assert.equal(parseAnalysisDraft(null), undefined);
  });

  it('describes a strict schema: every property required, nothing extra', () => {
    const visit = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) {
        return;
      }
      const record = node as Record<string, unknown>;
      if (record['type'] === 'object') {
        assert.equal(record['additionalProperties'], false);
        const properties = Object.keys(record['properties'] as object);
        assert.deepEqual(record['required'], properties);
      }
      Object.values(record).forEach(visit);
    };
    visit(analysisDraftJsonSchema);
  });
});
