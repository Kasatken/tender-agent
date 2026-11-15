import { foldForSearch } from '../../../kernel/search-text.ts';
import type { ProcurementLaw } from '../../../modules/ingestion/index.ts';
import { procurementLaws } from '../../../modules/ingestion/index.ts';
import type { ReadinessState, WorkspaceEntry } from '../../workspace.ts';
import { hoursUntil } from './common.ts';
import { tenderSummaryDto } from './tender-dto.ts';

type OverviewQuery = {
  readonly law: ProcurementLaw | undefined;
  readonly onlyRelevant: boolean;
  readonly text: string;
  readonly limit: number;
  readonly offset: number;
};

const urgentHours = 72;

const boundedInteger = (raw: string | null, fallback: number, min: number, max: number): number => {
  const value = raw === null ? Number.NaN : Number(raw);
  if (!Number.isSafeInteger(value)) {
    return fallback;
  }
  return Math.min(Math.max(value, min), max);
};

const parseLaw = (raw: string | null): ProcurementLaw | undefined =>
  procurementLaws.find((law) => law === raw);

export const parseOverviewQuery = (params: URLSearchParams): OverviewQuery => ({
  law: parseLaw(params.get('law')),
  onlyRelevant: params.get('show') === 'relevant',
  text: foldForSearch(params.get('q') ?? ''),
  limit: boundedInteger(params.get('limit'), 50, 1, 200),
  offset: boundedInteger(params.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER),
});

const matchesText = (entry: WorkspaceEntry, text: string): boolean => {
  if (text === '') {
    return true;
  }
  const { tender } = entry;
  const searchable = `${tender.title} ${tender.customer.name} ${tender.key.registryNumber}`;
  return foldForSearch(searchable).includes(text);
};

const matchesQuery = (entry: WorkspaceEntry, query: OverviewQuery): boolean => {
  const lawMatches = query.law === undefined || entry.tender.key.law === query.law;
  const relevanceMatches = !query.onlyRelevant || entry.verdict.kind === 'relevant';
  return lawMatches && relevanceMatches && matchesText(entry, query.text);
};

const isClosingSoon = (entry: WorkspaceEntry, now: Date): boolean => {
  const hours = hoursUntil(entry.tender.applicationDeadline, now);
  return hours !== null && hours >= 0 && hours < urgentHours;
};

const overviewStats = (entries: readonly WorkspaceEntry[], now: Date) => {
  const relevant = entries.filter((entry) => entry.verdict.kind === 'relevant');
  const countByReadiness = (state: ReadinessState): number =>
    relevant.filter((entry) => entry.readiness.state === state).length;
  return {
    total: entries.length,
    relevant: relevant.length,
    ineligible: entries.length - relevant.length,
    ready: countByReadiness('ready'),
    gaps: countByReadiness('gaps'),
    manual: countByReadiness('manual'),
    notAnalyzed: countByReadiness('not_analyzed'),
    relevantNmckKopecks: relevant.reduce((sum, entry) => sum + (entry.tender.nmck ?? 0), 0),
    closingIn72h: relevant.filter((entry) => isClosingSoon(entry, now)).length,
  };
};

export const overviewDto = (
  entries: readonly WorkspaceEntry[],
  query: OverviewQuery,
  now: Date,
) => {
  const matching = entries.filter((entry) => matchesQuery(entry, query));
  const page = matching.slice(query.offset, query.offset + query.limit);
  return {
    generatedAt: now.toISOString(),
    stats: overviewStats(entries, now),
    total: matching.length,
    items: page.map((entry) => tenderSummaryDto(entry, now)),
  };
};
