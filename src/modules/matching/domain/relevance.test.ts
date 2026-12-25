import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Okpd2Code, RegionCode } from '../../../kernel/classifiers.ts';
import type { Kopecks } from '../../../kernel/money.ts';
import type { Tender } from '../../ingestion/index.ts';
import type { CompanyProfile } from '../../profiles/index.ts';
import { checkEligibility } from './eligibility.ts';
import { assessRelevance, compareByRelevance, noSignals } from './relevance.ts';
import { foundTerms, termCoverage } from './text-rank.ts';

const now = new Date('2026-11-07T09:00:00Z');

const tender = (overrides: Partial<Tender> = {}): Tender => ({
  key: { law: '44-FZ', registryNumber: '1', version: 0 },
  title: 'Поставка ноутбуков для нужд школы',
  customer: { inn: '7700000000', name: 'Школа', regionCode: '77' as RegionCode },
  nmck: 1_000_000_00 as Kopecks,
  okpd2: ['26.20.11.110' as Okpd2Code],
  ktru: [],
  deliveryRegionCodes: [],
  publishedAt: new Date('2026-11-01T00:00:00Z'),
  applicationDeadline: new Date('2026-11-20T06:00:00Z'),
  applicationSecurity: undefined,
  contractSecurity: undefined,
  documents: [],
  sourceUrl: 'https://example.test/1',
  contentHash: 'h',
  ...overrides,
});

const profile: CompanyProfile = {
  tenantId: 't',
  okpd2: ['26.20' as Okpd2Code],
  ktru: [],
  regions: ['77' as RegionCode, '50' as RegionCode],
  nmck: { min: 100_000_00 as Kopecks, max: 5_000_000_00 as Kopecks },
  keywords: ['ноутбук', 'сервер'],
  credentials: [],
};

const kinds = (failures: readonly { kind: string }[]): string[] =>
  failures.map((failure) => failure.kind);

describe('eligibility', () => {
  it('passes a tender that fits every hard criterion', () => {
    assert.deepEqual(checkEligibility(tender(), profile, now), []);
  });

  it('lists every failed hard criterion', () => {
    const failures = checkEligibility(
      tender({
        applicationDeadline: new Date('2026-11-07T08:00:00Z'),
        nmck: 10_000_000_00 as Kopecks,
        customer: { inn: '1', name: 'x', regionCode: '23' as RegionCode },
        okpd2: ['41.20.40.000' as Okpd2Code],
      }),
      profile,
      now,
    );
    assert.deepEqual(kinds(failures), [
      'eligibility.deadline_passed',
      'eligibility.above_nmck_range',
      'eligibility.region_mismatch',
      'eligibility.classifier_mismatch',
    ]);
  });

  it('accepts delivery regions and unknown values as non-blocking', () => {
    const viaDelivery = tender({
      customer: { inn: '1', name: 'x', regionCode: '23' as RegionCode },
      deliveryRegionCodes: ['50' as RegionCode],
    });
    assert.deepEqual(checkEligibility(viaDelivery, profile, now), []);
    const unknowns = tender({ nmck: undefined, applicationDeadline: undefined });
    assert.deepEqual(checkEligibility(unknowns, profile, now), []);
  });

  it('matches by ktru when okpd2 does not match', () => {
    const withKtru = { ...profile, ktru: ['26.20.11.110-00000001'] };
    const byKtru = tender({ okpd2: ['41.20' as Okpd2Code], ktru: ['26.20.11.110-00000001'] });
    assert.deepEqual(checkEligibility(byKtru, withKtru, now), []);
  });
});

describe('relevance', () => {
  it('explains the score with classifier, keyword and search signals', () => {
    const verdict = assessRelevance(
      tender(),
      profile,
      { textRank: 0.5, vectorSimilarity: 0.8 },
      now,
    );
    assert.deepEqual(verdict, {
      kind: 'relevant',
      score: 0.76,
      reasons: [
        {
          kind: 'relevance.classifier',
          hit: { kind: 'okpd2', profileCode: '26.20', tenderCode: '26.20.11.110' },
        },
        { kind: 'relevance.keyword', keyword: 'ноутбук' },
        { kind: 'relevance.full_text', rank: 0.5 },
        { kind: 'relevance.semantic', similarity: 0.8 },
      ],
    });
  });

  it('clamps broken signals and omits negligible ones from reasons', () => {
    const verdict = assessRelevance(
      tender(),
      profile,
      { textRank: Number.NaN, vectorSimilarity: 7 },
      now,
    );
    assert.ok(verdict.kind === 'relevant');
    assert.equal(verdict.score, 0.7);
    assert.deepEqual(
      verdict.reasons.map((reason) => reason.kind),
      ['relevance.classifier', 'relevance.keyword', 'relevance.semantic'],
    );
  });

  it('returns ineligibility instead of a score', () => {
    const verdict = assessRelevance(
      tender({ okpd2: [] }),
      profile,
      { textRank: 1, vectorSimilarity: 1 },
      now,
    );
    assert.deepEqual(verdict, {
      kind: 'ineligible',
      failures: [{ kind: 'eligibility.classifier_mismatch' }],
    });
  });
});

describe('ranking', () => {
  it('orders by score, then by nearest deadline, ineligible last', () => {
    const tenders = [
      tender({ key: { law: '44-FZ', registryNumber: 'off', version: 0 }, okpd2: [] }),
      tender({
        key: { law: '44-FZ', registryNumber: 'late', version: 0 },
        applicationDeadline: new Date('2026-11-25T06:00:00Z'),
      }),
      tender({
        key: { law: '44-FZ', registryNumber: 'soon', version: 0 },
        applicationDeadline: new Date('2026-11-10T06:00:00Z'),
      }),
      tender({
        key: { law: '44-FZ', registryNumber: 'plain', version: 0 },
        title: 'Поставка мебели',
      }),
      tender({
        key: { law: '44-FZ', registryNumber: 'open', version: 0 },
        applicationDeadline: undefined,
      }),
      tender({
        key: { law: '44-FZ', registryNumber: 'open too', version: 0 },
        applicationDeadline: undefined,
      }),
    ];
    const ranked = tenders
      .map((item) => ({
        tender: item,
        verdict: assessRelevance(item, profile, noSignals, now),
      }))
      .sort(compareByRelevance);
    assert.deepEqual(
      ranked.map((item) => item.tender.key.registryNumber),
      ['soon', 'late', 'open', 'open too', 'plain', 'off'],
    );
  });
});

describe('term coverage', () => {
  it('measures the share of profile terms present in a text, case and ё insensitive', () => {
    const coverage = (terms: readonly string[], text: string): number =>
      termCoverage(terms, foundTerms(terms, text));
    assert.equal(coverage(['ноутбук', 'сервер'], 'Поставка НОУТБУКОВ и мышей'), 0.5);
    assert.equal(coverage(['еж'], 'Ёжик'), 1);
    assert.equal(coverage([], 'что угодно'), 0);
  });
});
