import type { VerifiedAnalysis, VerifiedCitation } from './analysis.ts';
import { canonicalText } from './quote-verification.ts';

export type AnalyzedVersion = {
  readonly text: string;
  readonly analysis: VerifiedAnalysis | undefined;
};

export type ObligationChange = {
  readonly source: 'requirement' | 'document';
  readonly statement: string;
  readonly citation: VerifiedCitation;
};

export type ObligationChanges = {
  readonly added: readonly ObligationChange[] | undefined;
  readonly removed: readonly ObligationChange[] | undefined;
};

const obligationsOf = (analysis: VerifiedAnalysis): readonly ObligationChange[] => [
  ...analysis.requirements.map(({ statement, citation }) => ({
    source: 'requirement' as const,
    statement,
    citation,
  })),
  ...analysis.documents
    .filter((document) => document.mandatory)
    .map(({ name, citation }) => ({ source: 'document' as const, statement: name, citation })),
];

const missingFrom = (
  { text }: AnalyzedVersion,
  analysis: VerifiedAnalysis | undefined,
): readonly ObligationChange[] | undefined => {
  const other = canonicalText(text.normalize('NFC'));
  if (analysis === undefined || other === '') {
    return undefined;
  }
  return obligationsOf(analysis).filter(
    ({ citation }) => !other.includes(canonicalText(citation.quote.normalize('NFC'))),
  );
};

export const compareObligations = (
  before: AnalyzedVersion,
  after: AnalyzedVersion,
): ObligationChanges => ({
  added: missingFrom(before, after.analysis),
  removed: missingFrom(after, before.analysis),
});
