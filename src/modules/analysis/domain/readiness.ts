import { foldForSearch, foldedContains } from '../../../kernel/search-text.ts';
import type { CompanyProfile, Credential, CredentialKind } from '../../profiles/index.ts';
import type { RequirementCategory, VerifiedAnalysis, VerifiedCitation } from './analysis.ts';
import type { VerificationReport } from './verify-analysis.ts';

export type ReadinessStatus = 'covered' | 'missing' | 'expires_before_deadline' | 'manual_check';

export type ChecklistItem = {
  readonly source: 'requirement' | 'document';
  readonly statement: string;
  readonly mandatory: boolean;
  readonly citation: VerifiedCitation;
  readonly status: ReadinessStatus;
  readonly credentialId: string | undefined;
};

export type DeadlineStatus =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'passed'; readonly at: Date }
  | { readonly kind: 'open'; readonly at: Date; readonly hoursLeft: number };

export type Checklist = {
  readonly items: readonly ChecklistItem[];
  readonly gaps: readonly ChecklistItem[];
  readonly deadline: DeadlineStatus;
};

export type ReadinessState = 'ready' | 'gaps' | 'manual';

export type Readiness = {
  readonly state: ReadinessState;
  readonly covered: number;
  readonly gaps: number;
  readonly manual: number;
  readonly unconfirmed: number;
  readonly unreadPages: number;
  readonly total: number;
};

export type ReadinessGaps = {
  readonly malformedMandatory?: number;
  readonly unreadPages?: number;
};

const credentialKindByCategory: Partial<Record<RequirementCategory, CredentialKind>> = {
  license: 'license',
  sro_membership: 'sro_membership',
  certificate: 'certificate',
  permit: 'permit',
};

const isValidAt = (credential: Credential, moment: Date | undefined): boolean =>
  credential.validUntil === undefined ||
  moment === undefined ||
  credential.validUntil.getTime() >= moment.getTime();

const findCredential = (
  credentials: readonly Credential[],
  kind: CredentialKind,
  statement: string,
): readonly Credential[] => {
  const folded = foldForSearch(statement);
  return credentials.filter(
    (credential) =>
      credential.kind === kind &&
      credential.matchTerms.some((term) => foldedContains(folded, term)),
  );
};

type Assessment = { readonly status: ReadinessStatus; readonly credentialId: string | undefined };

const assessCredential = (
  credentials: readonly Credential[],
  kind: CredentialKind,
  statement: string,
  deadline: Date | undefined,
): Assessment => {
  const candidates = findCredential(credentials, kind, statement);
  const valid = candidates.find((credential) => isValidAt(credential, deadline));
  if (valid !== undefined) {
    return { status: 'covered', credentialId: valid.id };
  }
  const [expired] = candidates;
  return expired === undefined
    ? { status: 'missing', credentialId: undefined }
    : { status: 'expires_before_deadline', credentialId: expired.id };
};

const applicationDeadline = (
  analysis: VerifiedAnalysis,
  fallback: Date | undefined,
): Date | undefined =>
  analysis.deadlines.find((deadline) => deadline.kind === 'application_end')?.at ?? fallback;

const deadlineStatus = (deadline: Date | undefined, now: Date): DeadlineStatus => {
  if (deadline === undefined) {
    return { kind: 'unknown' };
  }
  const hoursLeft = Math.floor((deadline.getTime() - now.getTime()) / 3_600_000);
  return deadline.getTime() <= now.getTime()
    ? { kind: 'passed', at: deadline }
    : { kind: 'open', at: deadline, hoursLeft };
};

const isGap = (item: ChecklistItem): boolean =>
  item.mandatory && (item.status === 'missing' || item.status === 'expires_before_deadline');

export const buildChecklist = (
  analysis: VerifiedAnalysis,
  profile: CompanyProfile,
  tenderDeadline: Date | undefined,
  now: Date,
): Checklist => {
  const deadline = applicationDeadline(analysis, tenderDeadline);
  const requirementItems = analysis.requirements.map((requirement): ChecklistItem => {
    const kind = credentialKindByCategory[requirement.category];
    const assessment: Assessment =
      kind === undefined
        ? { status: 'manual_check', credentialId: undefined }
        : assessCredential(profile.credentials, kind, requirement.statement, deadline);
    return {
      source: 'requirement',
      statement: requirement.statement,
      mandatory: true,
      citation: requirement.citation,
      ...assessment,
    };
  });
  const documentItems = analysis.documents.map((document): ChecklistItem => ({
    source: 'document',
    statement: document.name,
    mandatory: document.mandatory,
    citation: document.citation,
    ...assessCredential(profile.credentials, 'document', document.name, deadline),
  }));
  const items = [...requirementItems, ...documentItems];
  return { items, gaps: items.filter(isGap), deadline: deadlineStatus(deadline, now) };
};

export const assessReadiness = (
  checklist: Checklist,
  report: VerificationReport,
  { malformedMandatory = 0, unreadPages = 0 }: ReadinessGaps = {},
): Readiness => {
  const total = checklist.items.length;
  const gaps = checklist.gaps.length;
  const covered = checklist.items.filter((item) => item.status === 'covered').length;
  const manual = checklist.items.filter((item) => item.status === 'manual_check').length;
  const rejected = report.rejected.filter((item) => item.mandatory).length;
  const unconfirmed = rejected + malformedMandatory;
  const needsReview = manual > 0 || unconfirmed > 0 || unreadPages > 0 || total === 0;
  const state: ReadinessState = gaps > 0 ? 'gaps' : needsReview ? 'manual' : 'ready';
  return { state, covered, gaps, manual, unconfirmed, unreadPages, total };
};
