export type Citation = {
  readonly documentId: string;
  readonly page: number;
  readonly quote: string;
};

export type VerifiedCitation = Citation & {
  readonly start: number;
  readonly end: number;
  readonly occurrences: number;
};

export const requirementCategories = [
  'license',
  'sro_membership',
  'certificate',
  'permit',
  'experience',
  'financial',
  'registry_absence',
  'smp_status',
  'national_regime',
  'other',
] as const;
export type RequirementCategory = (typeof requirementCategories)[number];

export const deadlineKinds = [
  'application_end',
  'clarification_end',
  'bidding',
  'summary',
  'contract_signing',
  'delivery',
  'other',
] as const;
export type DeadlineKind = (typeof deadlineKinds)[number];

export const securityKinds = ['application', 'contract', 'warranty'] as const;
export type SecurityKind = (typeof securityKinds)[number];

export const riskCodes = [
  'short_deadline',
  'brand_without_equivalent',
  'excessive_experience',
  'high_security',
  'harsh_penalties',
  'contradictory_terms',
  'unusual_requirement',
  'other',
] as const;
export type RiskCode = (typeof riskCodes)[number];

export type Requirement<C> = {
  readonly category: RequirementCategory;
  readonly statement: string;
  readonly citation: C;
};

export type RequiredDocument<C> = {
  readonly name: string;
  readonly mandatory: boolean;
  readonly citation: C;
};

export type Deadline<C, T> = {
  readonly kind: DeadlineKind;
  readonly at: T;
  readonly citation: C;
};

export type Security<C> = {
  readonly kind: SecurityKind;
  readonly amountKopecks: number | undefined;
  readonly percent: number | undefined;
  readonly citation: C;
};

export type RiskFlag<C> = {
  readonly code: RiskCode;
  readonly statement: string;
  readonly citation: C;
};

export type AnalysisDraft = {
  readonly requirements: readonly Requirement<Citation>[];
  readonly documents: readonly RequiredDocument<Citation>[];
  readonly deadlines: readonly Deadline<Citation, string>[];
  readonly securities: readonly Security<Citation>[];
  readonly risks: readonly RiskFlag<Citation>[];
};

export type VerifiedAnalysis = {
  readonly requirements: readonly Requirement<VerifiedCitation>[];
  readonly documents: readonly RequiredDocument<VerifiedCitation>[];
  readonly deadlines: readonly Deadline<VerifiedCitation, Date>[];
  readonly securities: readonly Security<VerifiedCitation>[];
  readonly risks: readonly RiskFlag<VerifiedCitation>[];
};

export type AnalysisSection = keyof AnalysisDraft;
