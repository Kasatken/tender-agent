import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AnalysisDraft, VerifiedAnalysis } from './analysis.ts';
import type { ObligationChange } from './obligation-changes.ts';
import { compareObligations } from './obligation-changes.ts';
import { canonicalize, canonicalText } from './quote-verification.ts';
import { verifyAnalysis } from './verify-analysis.ts';

const fstec = 'Участник должен иметь действующую лицензию ФСТЭК России.';
const fsb = 'Участник должен иметь лицензию ФСБ России.';
const extract = 'Выписка из ЕГРЮЛ, полученная не ранее чем за 30 дней.';
const catalogue = 'Каталог продукции по желанию участника.';

const analyze = (text: string, requirements: string[], documents: [string, boolean][] = []) => {
  const cite = (quote: string) => ({ documentId: 'd', page: 1, quote });
  const draft: AnalysisDraft = {
    requirements: requirements.map((quote) => ({
      category: 'license',
      statement: `Пункт: ${quote}`,
      citation: cite(quote),
    })),
    documents: documents.map(([quote, mandatory]) => ({
      name: `Документ: ${quote}`,
      mandatory,
      citation: cite(quote),
    })),
    deadlines: [],
    securities: [],
    risks: [],
  };
  const { analysis, rejected } = verifyAnalysis(draft, () => text, { minChars: 10 });
  assert.equal(rejected.length, 0);
  return { text, analysis };
};

const quotes = (changes: readonly ObligationChange[] | undefined): string[] | undefined =>
  changes?.map((change) => change.citation.quote);

describe('obligation changes', () => {
  it('finds what appeared and what is gone by quotes, not by wording of the items', () => {
    const before = analyze(`${fstec}\n${extract}`, [fstec], [[extract, true]]);
    const after = analyze(`${fsb}\n${extract}`, [fsb], [[extract, true]]);
    const { added, removed } = compareObligations(before, after);
    assert.deepEqual(quotes(added), [fsb]);
    assert.deepEqual(quotes(removed), [fstec]);
    assert.equal(added?.[0]?.source, 'requirement');
  });

  it('does not report a sentence that only moved to other lines or pages', () => {
    const before = analyze(fstec, [fstec]);
    const moved = `Новая страница\n\n${fstec.replaceAll(' ', '\n')}`;
    assert.deepEqual(compareObligations(before, analyze(moved, [])).removed, []);
  });

  it('ignores optional documents: they do not oblige anyone', () => {
    const before = analyze(fstec, [fstec]);
    const after = analyze(`${fstec} ${catalogue}`, [fstec], [[catalogue, false]]);
    assert.deepEqual(compareObligations(before, after).added, []);
  });

  it('admits that it does not know when an analysis or a text is missing', () => {
    const analyzed = analyze(fstec, [fstec]);
    const waiting: { text: string; analysis: VerifiedAnalysis | undefined } = {
      text: fsb,
      analysis: undefined,
    };
    const beforeAnalysis = compareObligations(analyzed, waiting);
    assert.equal(beforeAnalysis.added, undefined);
    assert.deepEqual(quotes(beforeAnalysis.removed), [fstec]);
    const withoutText = compareObligations({ text: ' ', analysis: undefined }, analyzed);
    assert.deepEqual(withoutText, { added: undefined, removed: undefined });
  });
});

describe('canonical text', () => {
  it('gives the same text as the canonical form used for quotes', () => {
    const samples = ['', '  а  б ', 'а\u00AD\nб', '\u200B а \u200B\u00A0 б\uFEFF', 'а\t\tб\r\n'];
    for (const sample of samples) {
      assert.equal(canonicalText(sample), canonicalize(sample).text, JSON.stringify(sample));
    }
  });
});
