import type {
  ChecklistItem,
  RejectedItem,
  VerificationReport,
  VerifiedCitation,
} from '../../../modules/analysis/index.ts';
import {
  deadlineKindLabels,
  eligibilityLabel,
  readinessLabels,
  regionLabel,
  relevanceLabel,
  requirementCategoryLabels,
  riskLabels,
  securityKindLabels,
} from '../../presentation/labels.ts';
import type { DocumentLibrary, WorkspaceEntry } from '../../workspace.ts';
import { hoursUntil } from './common.ts';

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
    verdict: verdictDto(entry),
    readiness: entry.readiness,
    attention: attentionDto(entry),
  };
};

const citationDto = (citation: VerifiedCitation, library: DocumentLibrary) => ({
  documentId: citation.documentId,
  documentName: library.documentName(citation.documentId) ?? citation.documentId,
  page: citation.page,
  quote: citation.quote,
  start: citation.start,
  end: citation.end,
});

const checklistItemDto = (item: ChecklistItem, library: DocumentLibrary) => ({
  source: item.source,
  statement: item.statement,
  mandatory: item.mandatory,
  status: item.status,
  statusLabel: readinessLabels[item.status],
  citation: citationDto(item.citation, library),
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

const analysisDto = (
  entry: WorkspaceEntry,
  report: VerificationReport,
  library: DocumentLibrary,
) => {
  const { analysis, stats, rejected } = report;
  const checklist = entry.checklist?.items ?? [];
  return {
    checklist: checklist.map((item) => checklistItemDto(item, library)),
    requirements: analysis.requirements.map((requirement) => ({
      category: requirement.category,
      categoryLabel: requirementCategoryLabels[requirement.category],
      statement: requirement.statement,
    })),
    deadlines: analysis.deadlines.map((deadline) => ({
      kind: deadline.kind,
      label: deadlineKindLabels[deadline.kind],
      at: deadline.at.toISOString(),
      citation: citationDto(deadline.citation, library),
    })),
    securities: analysis.securities.map((security) => ({
      kind: security.kind,
      label: securityKindLabels[security.kind],
      amountKopecks: security.amountKopecks ?? null,
      percent: security.percent ?? null,
      citation: citationDto(security.citation, library),
    })),
    risks: analysis.risks.map((risk) => ({
      code: risk.code,
      label: riskLabels[risk.code],
      statement: risk.statement,
      citation: citationDto(risk.citation, library),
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

export const tenderDetailDto = (entry: WorkspaceEntry, library: DocumentLibrary, now: Date) => {
  const { tender, report } = entry;
  return {
    ...tenderSummaryDto(entry, now),
    okpd2: tender.okpd2,
    deliveryRegions: tender.deliveryRegionCodes.map(regionLabel),
    applicationSecurityKopecks: tender.applicationSecurity ?? null,
    contractSecurityKopecks: tender.contractSecurity ?? null,
    documents: tender.documents.map((document) => ({
      documentId: document.documentId,
      name: library.documentName(document.documentId) ?? document.fileName,
      url: document.url,
    })),
    analysis: report === undefined ? null : analysisDto(entry, report, library),
  };
};
