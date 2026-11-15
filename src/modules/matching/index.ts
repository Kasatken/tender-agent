export type {
  ClassifierHit,
  EligibilityAssessment,
  EligibilityFailure,
} from './domain/eligibility.ts';
export { assessEligibility, checkEligibility, classifierHits } from './domain/eligibility.ts';
export type {
  RankedTender,
  RelevanceReason,
  RelevanceVerdict,
  SearchSignals,
} from './domain/relevance.ts';
export { assessRelevance, noSignals, rankTenders, relevanceWeights } from './domain/relevance.ts';
export { termCoverage } from './domain/text-rank.ts';
