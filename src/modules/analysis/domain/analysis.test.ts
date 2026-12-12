import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CompanyProfile } from '../../profiles/index.ts';
import type { AnalysisDraft, Citation } from './analysis.ts';
import { authorizeSpend, cacheKeyMaterial, recordSpend } from './cost-budget.ts';
import type { EvalCase } from './evaluation.ts';
import { checkThresholds, evaluate, spanOverlapRatio } from './evaluation.ts';
import { canonicalize, locateQuote } from './quote-verification.ts';
import { assessReadiness, buildChecklist } from './readiness.ts';
import type { PageLookup } from './verify-analysis.ts';
import { verifyAnalysis } from './verify-analysis.ts';

const page1 = [
  '1. Требования к участникам закупки',
  'Участник должен иметь действующую лицензию ФСТЭК России на деятельность',
  'по технической защите конфиденциальной информации.',
  '',
  'Заявка подается до 20.11.2026 09:00 (МСК).',
].join('\n');

const page2 =
  'Обеспечение заявки:  1 % от НМЦК.\nВыписка из ЕГРЮЛ, выданная не ранее чем за 30 дней.';

const pages = new Map([
  ['doc-1:1', page1],
  ['doc-1:2', page2],
]);

const lookup: PageLookup = (documentId, page) => pages.get(`${documentId}:${page}`);
const options = { minChars: 15 };

const cite = (page: number, quote: string): Citation => ({ documentId: 'doc-1', page, quote });

describe('quote verification', () => {
  it('maps a quote across line breaks back to exact original offsets', () => {
    const quote = 'действующую лицензию ФСТЭК России на деятельность по технической защите';
    const located = locateQuote(page1, quote, options);
    assert.ok(located.ok);
    const original = page1.slice(located.value.start, located.value.end);
    assert.equal(canonicalize(original).text, quote);
    assert.ok(original.includes('\n'));
  });

  it('ignores invisible soft hyphens and non-breaking space runs only', () => {
    assert.equal(locateQuote(page2, 'Обеспечение заявки: 1 % от НМЦК.', options).ok, true);
    assert.equal(
      locateQuote('Конфиден­циальной информации', 'Конфиденциальной информации', options).ok,
      true,
    );
  });

  it('is strict about letters, case, punctuation and paraphrase', () => {
    const reject = (quote: string): string | undefined => {
      const result = locateQuote(page1, quote, options);
      return result.ok ? undefined : result.error.kind;
    };
    assert.equal(reject('действующую лицензию фстэк россии'), 'quote.not_found');
    assert.equal(reject('действующую лицензию ФСТЭК РФ на деятельность'), 'quote.not_found');
    assert.equal(reject('Заявка подается до 20.11.2026 09:00 (МСК)!'), 'quote.not_found');
    assert.equal(reject('лицензию'), 'quote.too_short');
  });

  it('counts repeated occurrences', () => {
    const located = locateQuote(
      'Срок поставки 10 дней. Срок поставки 10 дней.',
      'Срок поставки 10 дней.',
      options,
    );
    assert.ok(located.ok);
    assert.equal(located.value.occurrences, 2);
    assert.equal(located.value.start, 0);
  });
});

const draft: AnalysisDraft = {
  requirements: [
    {
      category: 'license',
      statement: 'Лицензия ФСТЭК на техническую защиту конфиденциальной информации',
      citation: cite(1, 'Участник должен иметь действующую лицензию ФСТЭК России на деятельность'),
    },
    {
      category: 'experience',
      statement: 'Опыт исполнения контрактов',
      citation: cite(1, 'Участник должен иметь опыт исполнения не менее трёх контрактов'),
    },
  ],
  documents: [
    {
      name: 'Выписка из ЕГРЮЛ',
      mandatory: true,
      citation: cite(2, 'Выписка из ЕГРЮЛ, выданная не ранее чем за 30 дней.'),
    },
  ],
  deadlines: [
    {
      kind: 'application_end',
      at: '2026-11-20T09:00:00+03:00',
      citation: cite(1, 'Заявка подается до 20.11.2026 09:00 (МСК).'),
    },
    {
      kind: 'summary',
      at: 'двадцатое ноября',
      citation: cite(1, 'Заявка подается до 20.11.2026 09:00 (МСК).'),
    },
  ],
  securities: [
    {
      kind: 'application',
      amountKopecks: undefined,
      percent: 1,
      citation: cite(2, 'Обеспечение заявки: 1 % от НМЦК.'),
    },
  ],
  risks: [
    {
      code: 'other',
      statement: 'Ссылка на несуществующий документ',
      citation: cite(9, 'Любой текст достаточной длины'),
    },
  ],
};

describe('verifyAnalysis', () => {
  const report = verifyAnalysis(draft, lookup, options);

  it('keeps only items whose quotes are found verbatim on the cited page', () => {
    assert.equal(report.analysis.requirements.length, 1);
    assert.equal(report.analysis.documents.length, 1);
    assert.equal(report.analysis.securities.length, 1);
    assert.equal(report.analysis.risks.length, 0);
    assert.deepEqual(
      report.rejected.map((item) => [item.section, item.index, item.reason.kind]),
      [
        ['requirements', 1, 'quote.not_found'],
        ['deadlines', 1, 'citation.invalid_date'],
        ['risks', 0, 'citation.unknown_page'],
      ],
    );
  });

  it('parses verified deadlines with explicit offsets', () => {
    assert.equal(report.analysis.deadlines[0]?.at.toISOString(), '2026-11-20T06:00:00.000Z');
  });

  it('reports the share of verified citations', () => {
    assert.deepEqual(report.stats, { total: 7, verified: 4, rate: 4 / 7 });
  });

  it('builds a readiness checklist with gaps against the company profile', () => {
    const profile: CompanyProfile = {
      tenantId: 't',
      okpd2: [],
      ktru: [],
      regions: [],
      nmck: { min: undefined, max: undefined },
      keywords: ['защита информации'],
      credentials: [
        {
          id: 'lic-1',
          kind: 'license',
          title: 'Лицензия ФСТЭК',
          matchTerms: ['лицензия фстэк'],
          validUntil: new Date('2026-11-10T00:00:00Z'),
        },
      ],
    };
    const checklist = buildChecklist(
      report.analysis,
      profile,
      undefined,
      new Date('2026-11-07T06:00:00Z'),
    );
    assert.deepEqual(
      checklist.items.map((item) => [item.source, item.status, item.credentialId]),
      [
        ['requirement', 'expires_before_deadline', 'lic-1'],
        ['document', 'missing', undefined],
      ],
    );
    assert.equal(checklist.gaps.length, 2);
    assert.deepEqual(checklist.deadline, {
      kind: 'open',
      at: new Date('2026-11-20T06:00:00Z'),
      hoursLeft: 312,
    });
    const renewed = {
      ...profile,
      credentials: profile.credentials.map((credential) => ({
        ...credential,
        validUntil: undefined,
      })),
    };
    const after = buildChecklist(
      report.analysis,
      renewed,
      undefined,
      new Date('2026-11-21T00:00:00Z'),
    );
    assert.equal(after.items[0]?.status, 'covered');
    assert.equal(after.deadline.kind, 'passed');
  });
});

describe('assessReadiness', () => {
  const now = new Date('2026-11-07T06:00:00Z');
  const fullyCovered: CompanyProfile = {
    tenantId: 't',
    okpd2: [],
    ktru: [],
    regions: [],
    nmck: { min: undefined, max: undefined },
    keywords: ['защита информации'],
    credentials: [
      {
        id: 'lic-1',
        kind: 'license',
        title: 'Лицензия ФСТЭК',
        matchTerms: ['лицензия фстэк'],
        validUntil: undefined,
      },
      {
        id: 'egrul',
        kind: 'document',
        title: 'Выписка из ЕГРЮЛ',
        matchTerms: ['егрюл'],
        validUntil: undefined,
      },
    ],
  };
  const phantom = cite(1, 'Такой цитаты в документации закупки нет');
  const [license] = draft.requirements;
  const [extract] = draft.documents;
  assert.ok(license !== undefined && extract !== undefined);
  const clean: AnalysisDraft = { ...draft, requirements: [license], documents: [extract] };

  const readinessOf = (candidate: AnalysisDraft, profile = fullyCovered) => {
    const report = verifyAnalysis(candidate, lookup, options);
    return assessReadiness(buildChecklist(report.analysis, profile, undefined, now), report);
  };

  it('is ready only when every mandatory item is confirmed and covered', () => {
    const readiness = readinessOf(clean);
    assert.equal(readiness.state, 'ready');
    assert.equal(readiness.unconfirmed, 0);
  });

  it('asks for a manual check when a mandatory quote was rejected', () => {
    const requirement = readinessOf({
      ...clean,
      requirements: [license, { ...license, citation: phantom }],
    });
    assert.equal(requirement.state, 'manual');
    assert.equal(requirement.unconfirmed, 1);
    const document = readinessOf({ ...clean, documents: [{ ...extract, citation: phantom }] });
    assert.equal(document.state, 'manual');
    assert.equal(document.unconfirmed, 1);
  });

  it('is never ready with an empty checklist', () => {
    const allRejected = readinessOf({
      ...clean,
      requirements: [{ ...license, citation: phantom }],
      documents: [{ ...extract, citation: phantom }],
    });
    assert.deepEqual([allRejected.state, allRejected.total], ['manual', 0]);
    assert.equal(readinessOf({ ...clean, requirements: [], documents: [] }).state, 'manual');
  });

  it('ignores rejected optional documents, deadlines and risks', () => {
    const optional = { ...extract, mandatory: false, citation: phantom };
    const readiness = readinessOf({ ...clean, documents: [extract, optional] });
    assert.equal(readiness.state, 'ready');
  });

  it('puts known gaps above unconfirmed items', () => {
    const readiness = readinessOf(
      { ...clean, requirements: [license, { ...license, citation: phantom }] },
      { ...fullyCovered, credentials: [] },
    );
    assert.equal(readiness.state, 'gaps');
    assert.equal(readiness.unconfirmed, 1);
  });
});

describe('cost budget and cache key', () => {
  it('refuses spending beyond the per-tender limit', () => {
    const budget = { limitMicros: 1_000_000, spentMicros: 0 };
    assert.equal(authorizeSpend(budget, 600_000).ok, true);
    const spent = recordSpend(budget, 600_000);
    assert.deepEqual(authorizeSpend(spent, 500_000), {
      ok: false,
      error: { kind: 'budget.exceeded', remainingMicros: 400_000, requestedMicros: 500_000 },
    });
  });

  it('builds the same cache key regardless of document order', () => {
    const base = { promptVersion: 'p1', schemaVersion: 's1', model: 'm' };
    assert.equal(
      cacheKeyMaterial({ ...base, contentHashes: ['b', 'a', 'b'] }),
      cacheKeyMaterial({ ...base, contentHashes: ['a', 'b'] }),
    );
    assert.notEqual(
      cacheKeyMaterial({ ...base, contentHashes: ['a'] }),
      cacheKeyMaterial({ ...base, model: 'other', contentHashes: ['a'] }),
    );
  });
});

const span = (start: number, end: number, page = 1) => ({ documentId: 'd', page, start, end });

describe('evaluation', () => {
  it('measures span overlap only within the same page', () => {
    assert.equal(spanOverlapRatio(span(0, 10), span(5, 15)), 5 / 15);
    assert.equal(spanOverlapRatio(span(0, 10), span(0, 10, 2)), 0);
  });

  it('computes micro precision, recall and verified citation share', () => {
    const cases: EvalCase[] = [
      {
        tenderId: 'a',
        gold: [span(0, 10), span(20, 30)],
        predicted: [span(1, 10), span(50, 60)],
        citationsTotal: 4,
        citationsVerified: 3,
      },
      {
        tenderId: 'b',
        gold: [span(0, 10)],
        predicted: [span(0, 10)],
        citationsTotal: 1,
        citationsVerified: 1,
      },
    ];
    assert.deepEqual(evaluate(cases, 0.5), {
      cases: 2,
      precision: 2 / 3,
      recall: 2 / 3,
      citationVerifiedRate: 0.8,
    });
  });

  it('matches each gold span at most once', () => {
    const cases: EvalCase[] = [
      {
        tenderId: 'a',
        gold: [span(0, 10)],
        predicted: [span(0, 10), span(0, 10)],
        citationsTotal: 2,
        citationsVerified: 2,
      },
    ];
    assert.equal(evaluate(cases, 0.5).precision, 0.5);
  });

  it('fails the gate below thresholds, including too few labeled tenders', () => {
    const metrics = { cases: 3, precision: 0.9, recall: 0.6, citationVerifiedRate: 1 };
    const result = checkThresholds(metrics, {
      minCases: 20,
      minPrecision: 0.8,
      minRecall: 0.7,
      minCitationVerifiedRate: 0.95,
    });
    assert.ok(!result.ok);
    assert.deepEqual(
      result.error.map((failure) => failure.metric),
      ['cases', 'recall'],
    );
  });
});

describe('verification cost', () => {
  it('reads and canonicalizes each cited page once per analysis', () => {
    const calls: string[] = [];
    const counting: PageLookup = (documentId, page) => {
      calls.push(`${documentId}:${page}`);
      return lookup(documentId, page);
    };
    const quote = 'действующую лицензию ФСТЭК России на деятельность';
    const draft: AnalysisDraft = {
      requirements: [
        { category: 'license', statement: 'Лицензия ФСТЭК', citation: cite(1, quote) },
        { category: 'other', statement: 'Ещё раз', citation: cite(1, quote) },
      ],
      documents: [
        {
          name: 'Выписка из ЕГРЮЛ',
          mandatory: true,
          citation: cite(2, 'Выписка из ЕГРЮЛ, выданная не ранее'),
        },
      ],
      deadlines: [],
      securities: [],
      risks: [{ code: 'other', statement: 'x', citation: cite(1, quote) }],
    };
    const report = verifyAnalysis(draft, counting, options);
    assert.equal(report.stats.verified, 4);
    assert.deepEqual(calls.sort(), ['doc-1:1', 'doc-1:2']);
  });
});
