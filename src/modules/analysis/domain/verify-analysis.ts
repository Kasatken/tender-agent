import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type {
  AnalysisDraft,
  AnalysisSection,
  Citation,
  Deadline,
  VerifiedAnalysis,
  VerifiedCitation,
} from './analysis.ts';
import type { CanonicalText, QuoteOptions, QuoteRejection } from './quote-verification.ts';
import { canonicalize, locateQuote, locateQuoteIn } from './quote-verification.ts';

export type PageLookup = (documentId: string, page: number) => string | undefined;

export type CitationRejection =
  | QuoteRejection
  | { readonly kind: 'citation.unknown_page'; readonly documentId: string; readonly page: number }
  | { readonly kind: 'citation.invalid_date'; readonly value: string };

export type RejectedItem = {
  readonly section: AnalysisSection;
  readonly index: number;
  readonly mandatory: boolean;
  readonly citation: Citation;
  readonly reason: CitationRejection;
};

export type VerificationStats = {
  readonly total: number;
  readonly verified: number;
  readonly rate: number;
};

export type VerificationReport = {
  readonly analysis: VerifiedAnalysis;
  readonly rejected: readonly RejectedItem[];
  readonly stats: VerificationStats;
};

type Cited = { readonly citation: Citation };
type WithVerified<T extends Cited> = Omit<T, 'citation'> & { readonly citation: VerifiedCitation };

const isoWithOffset =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export const verifyCitation = (
  citation: Citation,
  lookup: PageLookup,
  options: QuoteOptions,
): Result<VerifiedCitation, CitationRejection> => {
  const pageText = lookup(citation.documentId, citation.page);
  if (pageText === undefined) {
    return err({
      kind: 'citation.unknown_page',
      documentId: citation.documentId,
      page: citation.page,
    });
  }
  const located = locateQuote(pageText, citation.quote, options);
  return located.ok ? ok({ ...citation, ...located.value }) : located;
};

type CanonicalLookup = (documentId: string, page: number) => CanonicalText | undefined;

const memoizedCanonicalLookup = (lookup: PageLookup): CanonicalLookup => {
  const cache = new Map<string, CanonicalText | undefined>();
  return (documentId, page) => {
    const key = `${documentId}\u0000${page}`;
    if (!cache.has(key)) {
      const text = lookup(documentId, page);
      cache.set(key, text === undefined ? undefined : canonicalize(text));
    }
    return cache.get(key);
  };
};

const verifyWith = (
  citation: Citation,
  pages: CanonicalLookup,
  options: QuoteOptions,
): Result<VerifiedCitation, CitationRejection> => {
  const page = pages(citation.documentId, citation.page);
  if (page === undefined) {
    return err({
      kind: 'citation.unknown_page',
      documentId: citation.documentId,
      page: citation.page,
    });
  }
  const located = locateQuoteIn(page, citation.quote, options);
  return located.ok ? ok({ ...citation, ...located.value }) : located;
};

const isMandatory = (section: AnalysisSection, item: object): boolean =>
  section === 'requirements' ||
  (section === 'documents' && (!('mandatory' in item) || item.mandatory !== false));

type IndexedItem<T> = { readonly index: number; readonly value: T };

type SectionResult<T> = {
  readonly items: readonly IndexedItem<T>[];
  readonly rejected: readonly RejectedItem[];
};

const verifySection = <T extends Cited>(
  section: AnalysisSection,
  items: readonly T[],
  pages: CanonicalLookup,
  options: QuoteOptions,
): SectionResult<WithVerified<T>> => {
  const verified: IndexedItem<WithVerified<T>>[] = [];
  const rejected: RejectedItem[] = [];
  items.forEach((item, index) => {
    const result = verifyWith(item.citation, pages, options);
    if (result.ok) {
      verified.push({ index, value: { ...item, citation: result.value } });
    } else {
      rejected.push({
        section,
        index,
        mandatory: isMandatory(section, item),
        citation: item.citation,
        reason: result.error,
      });
    }
  });
  return { items: verified, rejected };
};

const parseDeadline = (
  deadline: WithVerified<Deadline<Citation, string>>,
): Result<Deadline<VerifiedCitation, Date>, CitationRejection> => {
  const at = new Date(deadline.at);
  return isoWithOffset.test(deadline.at) && !Number.isNaN(at.getTime())
    ? ok({ ...deadline, at })
    : err({ kind: 'citation.invalid_date', value: deadline.at });
};

const verifyDeadlines = (
  items: readonly Deadline<Citation, string>[],
  pages: CanonicalLookup,
  options: QuoteOptions,
): SectionResult<Deadline<VerifiedCitation, Date>> => {
  const cited = verifySection('deadlines', items, pages, options);
  const parsed: IndexedItem<Deadline<VerifiedCitation, Date>>[] = [];
  const rejected: RejectedItem[] = [...cited.rejected];
  for (const { index, value } of cited.items) {
    const result = parseDeadline(value);
    if (result.ok) {
      parsed.push({ index, value: result.value });
    } else {
      rejected.push({
        section: 'deadlines',
        index,
        mandatory: false,
        citation: value.citation,
        reason: result.error,
      });
    }
  }
  return { items: parsed, rejected };
};

const values = <T>(section: SectionResult<T>): readonly T[] =>
  section.items.map((item) => item.value);

const countItems = (draft: AnalysisDraft): number =>
  draft.requirements.length +
  draft.documents.length +
  draft.deadlines.length +
  draft.securities.length +
  draft.risks.length;

export const verifyAnalysis = (
  draft: AnalysisDraft,
  lookup: PageLookup,
  options: QuoteOptions,
): VerificationReport => {
  const pages = memoizedCanonicalLookup(lookup);
  const requirements = verifySection('requirements', draft.requirements, pages, options);
  const documents = verifySection('documents', draft.documents, pages, options);
  const deadlines = verifyDeadlines(draft.deadlines, pages, options);
  const securities = verifySection('securities', draft.securities, pages, options);
  const risks = verifySection('risks', draft.risks, pages, options);
  const rejected = [
    ...requirements.rejected,
    ...documents.rejected,
    ...deadlines.rejected,
    ...securities.rejected,
    ...risks.rejected,
  ];
  const total = countItems(draft);
  const verified = total - rejected.length;
  return {
    analysis: {
      requirements: values(requirements),
      documents: values(documents),
      deadlines: values(deadlines),
      securities: values(securities),
      risks: values(risks),
    },
    rejected,
    stats: { total, verified, rate: total === 0 ? 1 : verified / total },
  };
};
