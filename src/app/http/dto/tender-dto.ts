import type {
  ChecklistItem,
  ObligationChange,
  RejectedItem,
  VerificationReport,
  VerifiedCitation,
} from '../../../modules/analysis/index.ts';
import type { TermChange } from '../../../modules/ingestion/index.ts';
import {
  deadlineKindLabels,
  eligibilityLabel,
  readinessLabels,
  regionLabel,
  relevanceLabel,
  requirementCategoryLabels,
  riskLabels,
  securityKindLabels,
  termLabels,
} from '../../presentation/labels.ts';
import type { JobState } from '../../analysis-jobs.ts';
import type { TenderDocument } from '../../document-library.ts';
import type { WorkspaceEntry } from '../../feed/feed.ts';
import type { TenderRevision } from '../../tender-history.ts';
import { hoursUntil } from './common.ts';

type Documents = ReadonlyMap<string, TenderDocument>;

const indexDocuments = (documents: readonly TenderDocument[]): Documents =>
  new Map(documents.map((document) => [document.documentId, document]));

const verdictDto = (entry: WorkspaceEntry) => {
  const verdict = entry.verdict;
  if (verdict.kind === 'relevant') {
    return {
      kind: 'relevant',
      score: verdict.score,
      reasons: verdict.reasons.map(relevanceLabel),
    };
  }
  return {
    kind: 'ineligible',
    score: 0,
    reasons: verdict.failures.map(eligibilityLabel),
  };
};

const attentionDto = (entry: WorkspaceEntry) => {
  const items = entry.checklist?.items ?? [];
  const manual = items.filter((item) => item.status === 'manual_check');
  return {
    missing: (entry.checklist?.gaps ?? []).map((item) => item.statement),
    manual: manual.map((item) => item.statement),
  };
};

export const tenderSummaryDto = (entry: WorkspaceEntry, now: Date) => {
  const { tender } = entry;
  const regionCode = tender.customer.regionCode;
  return {
    id: entry.id,
    law: tender.key.law,
    registryNumber: tender.key.registryNumber,
    title: tender.title,
    customer: {
      name: tender.customer.name,
      inn: tender.customer.inn,
      region: regionCode === undefined ? null : regionLabel(regionCode),
    },
    nmckKopecks: tender.nmck ?? null,
    publishedAt: tender.publishedAt.toISOString(),
    deadline: tender.applicationDeadline?.toISOString() ?? null,
    hoursLeft: hoursUntil(tender.applicationDeadline, now),
    sourceUrl: tender.sourceUrl,
    isRevised: entry.isRevised,
    verdict: verdictDto(entry),
    readiness: entry.readiness,
    attention: attentionDto(entry),
  };
};

const citationDto = (citation: VerifiedCitation, documents: Documents) => ({
  documentId: citation.documentId,
  documentName: documents.get(citation.documentId)?.name ?? citation.documentId,
  page: citation.page,
  isPageApproximate: documents.get(citation.documentId)?.summary?.pagination === 'approximate',
  quote: citation.quote,
  start: citation.start,
  end: citation.end,
});

const checklistItemDto = (item: ChecklistItem, documents: Documents) => ({
  source: item.source,
  statement: item.statement,
  mandatory: item.mandatory,
  status: item.status,
  statusLabel: readinessLabels[item.status],
  citation: citationDto(item.citation, documents),
});

const rejectionReason = (item: RejectedItem): string => {
  switch (item.reason.kind) {
    case 'quote.not_found':
      return 'Цитата не найдена в документе';
    case 'quote.too_short':
      return 'Цитата слишком короткая для проверки';
    case 'citation.unknown_page':
      return 'Указана несуществующая страница';
    case 'citation.invalid_date':
      return 'Дата не распознана';
  }
};

const analysisDto = (entry: WorkspaceEntry, report: VerificationReport, documents: Documents) => {
  const { analysis, stats, rejected } = report;
  const checklist = entry.checklist?.items ?? [];
  return {
    checklist: checklist.map((item) => checklistItemDto(item, documents)),
    requirements: analysis.requirements.map((requirement) => ({
      category: requirement.category,
      categoryLabel: requirementCategoryLabels[requirement.category],
      statement: requirement.statement,
    })),
    deadlines: analysis.deadlines.map((deadline) => ({
      kind: deadline.kind,
      label: deadlineKindLabels[deadline.kind],
      at: deadline.at.toISOString(),
      citation: citationDto(deadline.citation, documents),
    })),
    securities: analysis.securities.map((security) => ({
      kind: security.kind,
      label: securityKindLabels[security.kind],
      amountKopecks: security.amountKopecks ?? null,
      percent: security.percent ?? null,
      citation: citationDto(security.citation, documents),
    })),
    risks: analysis.risks.map((risk) => ({
      code: risk.code,
      label: riskLabels[risk.code],
      statement: risk.statement,
      citation: citationDto(risk.citation, documents),
    })),
    verification: {
      total: stats.total,
      verified: stats.verified,
      rejected: rejected.map((item) => ({
        quote: item.citation.quote,
        reason: rejectionReason(item),
      })),
    },
  };
};

const sourceDto = (entry: WorkspaceEntry) => {
  const source = entry.analysis?.source;
  if (source === undefined) {
    return null;
  }
  return source.kind === 'demo'
    ? { kind: 'demo' }
    : {
        kind: 'model',
        model: source.model,
        costUsd: Math.round(source.costMicros / 100) / 10_000,
        analyzedAt: source.analyzedAt.toISOString(),
      };
};

export const analysisJobDto = (
  entry: WorkspaceEntry,
  model: string | undefined,
  job: JobState = { state: 'idle' },
) => ({
  available: model !== undefined && entry.verdict.kind === 'relevant',
  state: job.state,
  message: job.state === 'failed' ? job.message : null,
  model: model ?? null,
  source: sourceDto(entry),
});

const documentDto = ({ documentId, name, url, isAttached, summary }: TenderDocument) => ({
  documentId,
  name,
  url: url ?? null,
  isAttached,
  pages: summary?.pageCount ?? null,
  unreadPages: summary?.unreadPages ?? [],
});

const termChangeDto = (change: TermChange) => {
  const { kind } = change;
  const label = termLabels[kind];
  return kind === 'deadline'
    ? {
        kind,
        label,
        before: change.before?.toISOString() ?? null,
        after: change.after?.toISOString() ?? null,
      }
    : { kind, label, before: change.before ?? null, after: change.after ?? null };
};

const obligationDtos = (changes: readonly ObligationChange[] | undefined, documents: Documents) =>
  changes?.map(({ source, statement, citation }) => ({
    source,
    statement,
    citation: citationDto(citation, documents),
  })) ?? null;

const revisionDto = (revision: TenderRevision, documents: Documents) => {
  const { version, publishedAt, terms, obligations } = revision;
  return {
    version,
    publishedAt: publishedAt.toISOString(),
    terms: terms.map(termChangeDto),
    obligations:
      obligations === undefined
        ? null
        : {
            added: obligationDtos(obligations.added, documents),
            removed: obligationDtos(
              obligations.removed,
              indexDocuments(obligations.previousDocuments),
            ),
          },
  };
};

export const tenderDetailDto = (
  entry: WorkspaceEntry,
  tenderDocuments: readonly TenderDocument[],
  revisions: readonly TenderRevision[],
  now: Date,
) => {
  const { tender, analysis } = entry;
  const documents = indexDocuments(tenderDocuments);
  return {
    ...tenderSummaryDto(entry, now),
    okpd2: tender.okpd2,
    deliveryRegions: tender.deliveryRegionCodes.map(regionLabel),
    applicationSecurityKopecks: tender.applicationSecurity ?? null,
    contractSecurityKopecks: tender.contractSecurity ?? null,
    documents: tenderDocuments.map(documentDto),
    revisions: revisions.map((revision) => revisionDto(revision, documents)),
    analysis: analysis === undefined ? null : analysisDto(entry, analysis.report, documents),
  };
};
