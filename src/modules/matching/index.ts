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
export {
  assessRelevance,
  compareByRelevance,
  noSignals,
  relevanceWeights,
  scoreRelevance,
} from './domain/relevance.ts';
export { foundTerms, termCoverage } from './domain/text-rank.ts';
