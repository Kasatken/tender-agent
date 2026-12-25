import type { Okpd2Code, RegionCode } from '../../kernel/classifiers.ts';
import type { Kopecks } from '../../kernel/money.ts';
import type { AnalysisDraft, Citation, Deadline, Security } from '../../modules/analysis/index.ts';
import type { DocumentText } from '../../modules/documents/index.ts';
import type { ProcurementLaw, Tender } from '../../modules/ingestion/index.ts';
import { formatDocumentRubles, moscowDay, moscowParts } from './moscow-time.ts';
import type { DemoEdition } from './tender-editions.ts';
import type { AnalysisSpec, TenderSpec } from './tender-specs.ts';

export type DemoNotice = {
  readonly tender: Tender;
  readonly document: DocumentText;
  readonly draft: AnalysisDraft | undefined;
};

type KeyDates = {
  readonly publishedAt: Date;
  readonly applicationDeadline: Date;
  readonly clarificationDeadline: Date;
  readonly summaryDate: Date;
};

type NoticeLines = {
  readonly deadline: string;
  readonly clarification: string;
  readonly summary: string;
  readonly applicationSecurity: string;
  readonly contractSecurity: string;
};

const noticeHeading = (law: ProcurementLaw): string =>
  law === '44-FZ'
    ? 'ИЗВЕЩЕНИЕ О ПРОВЕДЕНИИ ЭЛЕКТРОННОГО АУКЦИОНА'
    : 'ИЗВЕЩЕНИЕ О ПРОВЕДЕНИИ ЗАПРОСА КОТИРОВОК В ЭЛЕКТРОННОЙ ФОРМЕ';

const registrySearchUrl = (registryNumber: string): string =>
  `https://zakupki.gov.ru/epz/order/extendedsearch/results.html?searchString=${registryNumber}`;

const contentHash = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
};

const rublesToKopecks = (rubles: number): Kopecks => Math.round(rubles * 100) as Kopecks;

const keyDates = (spec: TenderSpec, now: Date): KeyDates => ({
  publishedAt: moscowDay(now, -spec.publishedDaysAgo, 10),
  applicationDeadline: moscowDay(now, spec.deadlineInDays, spec.deadlineHour),
  clarificationDeadline: moscowDay(now, spec.deadlineInDays - 2, 18),
  summaryDate: moscowDay(now, spec.deadlineInDays + 2, 12),
});

const dateAndTime = (moment: Date): string => {
  const parts = moscowParts(moment);
  return `${parts.date} ${parts.time}`;
};

const noticeLines = (spec: TenderSpec, dates: KeyDates): NoticeLines => {
  const applicationPercent = String(spec.applicationSecurityPercent).replace('.', ',');
  return {
    deadline:
      'Дата и время окончания срока подачи заявок: ' +
      `${dateAndTime(dates.applicationDeadline)} (МСК).`,
    clarification:
      'Запросы о даче разъяснений принимаются до ' +
      `${dateAndTime(dates.clarificationDeadline)} (МСК).`,
    summary:
      'Дата подведения итогов определения поставщика: ' + `${moscowParts(dates.summaryDate).date}.`,
    applicationSecurity:
      spec.applicationSecurityPercent > 0
        ? `Размер обеспечения заявки: ${applicationPercent} % ` +
          'от начальной (максимальной) цены контракта.'
        : 'Обеспечение заявки не требуется.',
    contractSecurity:
      `Размер обеспечения исполнения контракта: ${spec.contractSecurityPercent} % ` +
      'от цены контракта.',
  };
};

const generalTermsPage = (spec: TenderSpec, lines: NoticeLines): string =>
  [
    `${noticeHeading(spec.law)} № ${spec.registryNumber}`,
    '',
    `Объект закупки: ${spec.title}.`,
    `Заказчик: ${spec.customer.name}, ИНН ${spec.customer.inn}.`,
    `Начальная (максимальная) цена контракта: ${formatDocumentRubles(spec.nmckRubles)} руб.`,
    lines.deadline,
    lines.clarification,
    lines.summary,
    lines.applicationSecurity,
    lines.contractSecurity,
  ].join('\n');

const requirementsPage = (analysis: AnalysisSpec | undefined): string => {
  if (analysis === undefined) {
    return 'Требования к участникам закупки установлены в соответствии с законодательством.';
  }
  return [
    '1. Требования к участникам закупки',
    ...analysis.requirements.map((requirement) => requirement.text),
    '',
    '2. Состав заявки',
    ...analysis.documents.map((document) => document.text),
    '',
    '3. Условия исполнения',
    ...analysis.risks.map((risk) => risk.text),
  ].join('\n');
};

const draftDeadlines = (
  dates: KeyDates,
  lines: NoticeLines,
  cite: (page: number, quote: string) => Citation,
): Deadline<Citation, string>[] => [
  {
    kind: 'application_end',
    at: moscowParts(dates.applicationDeadline).iso,
    citation: cite(1, lines.deadline),
  },
  {
    kind: 'clarification_end',
    at: moscowParts(dates.clarificationDeadline).iso,
    citation: cite(1, lines.clarification),
  },
];

const draftSecurities = (
  spec: TenderSpec,
  lines: NoticeLines,
  cite: (page: number, quote: string) => Citation,
): Security<Citation>[] => {
  const security = (
    kind: Security<Citation>['kind'],
    percent: number,
    line: string,
  ): Security<Citation> => ({
    kind,
    amountKopecks: Math.round(spec.nmckRubles * percent),
    percent,
    citation: cite(1, line),
  });
  const contract = security('contract', spec.contractSecurityPercent, lines.contractSecurity);
  if (spec.applicationSecurityPercent === 0) {
    return [contract];
  }
  const application = security(
    'application',
    spec.applicationSecurityPercent,
    lines.applicationSecurity,
  );
  return [application, contract];
};

const analysisDraft = (
  analysis: AnalysisSpec,
  spec: TenderSpec,
  dates: KeyDates,
  lines: NoticeLines,
  documentId: string,
): AnalysisDraft => {
  const cite = (page: number, quote: string): Citation => ({ documentId, page, quote });
  const verifiableRequirements = analysis.requirements.map((requirement) => ({
    category: requirement.category,
    statement: requirement.statement,
    citation: cite(2, requirement.text),
  }));
  const hallucinatedRequirements = analysis.phantom.map((phantom) => ({
    category: phantom.category,
    statement: phantom.statement,
    citation: cite(2, phantom.quote),
  }));
  return {
    requirements: [...verifiableRequirements, ...hallucinatedRequirements],
    documents: analysis.documents.map((document) => ({
      name: document.name,
      mandatory: document.mandatory,
      citation: cite(2, document.text),
    })),
    deadlines: draftDeadlines(dates, lines, cite),
    securities: draftSecurities(spec, lines, cite),
    risks: analysis.risks.map((risk) => ({
      code: risk.code,
      statement: risk.statement,
      citation: cite(2, risk.text),
    })),
  };
};

const tenderFrom = (
  { spec, version }: DemoEdition,
  dates: KeyDates,
  document: DocumentText,
): Tender => {
  const nmck = rublesToKopecks(spec.nmckRubles);
  const percentOfNmck = (percent: number): Kopecks =>
    rublesToKopecks((spec.nmckRubles * percent) / 100);
  return {
    key: { law: spec.law, registryNumber: spec.registryNumber, version },
    title: spec.title,
    customer: {
      inn: spec.customer.inn,
      name: spec.customer.name,
      regionCode: spec.customer.region as RegionCode,
    },
    nmck,
    okpd2: spec.okpd2.map((code) => code as Okpd2Code),
    ktru: [],
    deliveryRegionCodes: spec.deliveryRegions.map((code) => code as RegionCode),
    publishedAt: dates.publishedAt,
    applicationDeadline: dates.applicationDeadline,
    applicationSecurity: percentOfNmck(spec.applicationSecurityPercent),
    contractSecurity: percentOfNmck(spec.contractSecurityPercent),
    documents: [
      {
        documentId: document.documentId,
        fileName: 'Извещение.pdf',
        url: registrySearchUrl(spec.registryNumber),
      },
    ],
    sourceUrl: registrySearchUrl(spec.registryNumber),
    contentHash: contentHash(document.pages.join('\n')),
  };
};

export const buildDemoNotice = (edition: DemoEdition, now: Date): DemoNotice => {
  const { spec, documentId } = edition;
  const dates = keyDates(spec, now);
  const lines = noticeLines(spec, dates);
  const document: DocumentText = {
    documentId,
    name: 'Извещение о закупке',
    pages: [generalTermsPage(spec, lines), requirementsPage(spec.analysis)],
    pagination: 'exact',
    unreadPages: [],
  };
  const draft =
    spec.analysis === undefined
      ? undefined
      : analysisDraft(spec.analysis, spec, dates, lines, documentId);
  return { tender: tenderFrom(edition, dates, document), document, draft };
};
