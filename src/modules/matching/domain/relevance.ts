import { foldForSearch, foldedContains } from '../../../kernel/search-text.ts';
import type { Tender } from '../../ingestion/index.ts';
import type { CompanyProfile } from '../../profiles/index.ts';
import type { ClassifierHit, EligibilityFailure } from './eligibility.ts';
import { assessEligibility } from './eligibility.ts';

export type SearchSignals = {
  readonly textRank: number;
  readonly vectorSimilarity: number;
};

export type RelevanceReason =
  | { readonly kind: 'relevance.classifier'; readonly hit: ClassifierHit }
  | { readonly kind: 'relevance.keyword'; readonly keyword: string }
  | { readonly kind: 'relevance.full_text'; readonly rank: number }
  | { readonly kind: 'relevance.semantic'; readonly similarity: number };

export type RelevanceVerdict =
  | { readonly kind: 'ineligible'; readonly failures: readonly EligibilityFailure[] }
  | {
      readonly kind: 'relevant';
      readonly score: number;
      readonly reasons: readonly RelevanceReason[];
    };

export type RankedTender = { readonly tender: Tender; readonly verdict: RelevanceVerdict };

export const relevanceWeights = {
  classifier: 0.4,
  keywords: 0.2,
  fullText: 0.2,
  semantic: 0.2,
} as const;

export const noSignals: SearchSignals = { textRank: 0, vectorSimilarity: 0 };

const signalFloor = 0.05;

const clampUnit = (value: number): number =>
  Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : 0;

const keywordHits = (tender: Tender, profile: CompanyProfile): readonly string[] => {
  const title = foldForSearch(tender.title);
  return profile.keywords.filter((keyword) => foldedContains(title, keyword));
};

const roundScore = (value: number): number => Math.round(value * 1000) / 1000;

const signalReasons = (signals: SearchSignals): readonly RelevanceReason[] => {
  const rank = clampUnit(signals.textRank);
  const similarity = clampUnit(signals.vectorSimilarity);
  return [
    ...(rank >= signalFloor ? [{ kind: 'relevance.full_text' as const, rank }] : []),
    ...(similarity >= signalFloor ? [{ kind: 'relevance.semantic' as const, similarity }] : []),
  ];
};

export const assessRelevance = (
  tender: Tender,
  profile: CompanyProfile,
  signals: SearchSignals,
  now: Date,
): RelevanceVerdict => {
  const { failures, hits } = assessEligibility(tender, profile, now);
  if (failures.length > 0) {
    return { kind: 'ineligible', failures };
  }
  const keywords = keywordHits(tender, profile);
  const keywordShare =
    profile.keywords.length === 0 ? 0 : keywords.length / profile.keywords.length;
  const score =
    (hits.length > 0 ? relevanceWeights.classifier : 0) +
    relevanceWeights.keywords * keywordShare +
    relevanceWeights.fullText * clampUnit(signals.textRank) +
    relevanceWeights.semantic * clampUnit(signals.vectorSimilarity);
  const reasons: readonly RelevanceReason[] = [
    ...hits.map((hit) => ({ kind: 'relevance.classifier' as const, hit })),
    ...keywords.map((keyword) => ({ kind: 'relevance.keyword' as const, keyword })),
    ...signalReasons(signals),
  ];
  return { kind: 'relevant', score: roundScore(score), reasons };
};

const verdictScore = (verdict: RelevanceVerdict): number =>
  verdict.kind === 'relevant' ? verdict.score : -1;

const deadlineOrder = (tender: Tender): number =>
  tender.applicationDeadline?.getTime() ?? Number.POSITIVE_INFINITY;

export const rankTenders = (
  tenders: readonly Tender[],
  profile: CompanyProfile,
  signalsFor: (tender: Tender) => SearchSignals,
  now: Date,
): readonly RankedTender[] =>
  tenders
    .map((tender) => ({
      tender,
      verdict: assessRelevance(tender, profile, signalsFor(tender), now),
    }))
    .sort(
      (left, right) =>
        verdictScore(right.verdict) - verdictScore(left.verdict) ||
        deadlineOrder(left.tender) - deadlineOrder(right.tender),
    );
