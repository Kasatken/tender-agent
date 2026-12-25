import { foldForSearch } from '../../../kernel/search-text.ts';
import { procurementLaws } from '../../../modules/ingestion/index.ts';
import type { FeedPage, FeedQuery, FeedStats } from '../../feed/feed.ts';
import { feedSorts, feedStates } from '../../feed/feed.ts';
import { tenderSummaryDto } from './tender-dto.ts';

const boundedInteger = (raw: string | null, fallback: number, min: number, max: number): number => {
  const value = raw === null ? Number.NaN : Number(raw);
  if (!Number.isSafeInteger(value)) {
    return fallback;
  }
  return Math.min(Math.max(value, min), max);
};

const oneOf = <T extends string>(allowed: readonly T[], raw: string | null): T | undefined =>
  allowed.find((value) => value === raw);

export const parseOverviewQuery = (params: URLSearchParams): FeedQuery => ({
  law: oneOf(procurementLaws, params.get('law')),
  onlyRelevant: params.get('show') === 'relevant',
  state: oneOf(feedStates, params.get('state')),
  text: foldForSearch(params.get('q') ?? ''),
  sort: oneOf(feedSorts, params.get('sort')) ?? 'score',
  limit: boundedInteger(params.get('limit'), 50, 1, 200),
  offset: boundedInteger(params.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER),
});

const statsDto = (stats: FeedStats) => ({
  total: stats.total,
  relevant: stats.relevant,
  ineligible: stats.ineligible,
  ready: stats.ready,
  gaps: stats.gaps,
  manual: stats.manual,
  notAnalyzed: stats.not_analyzed,
  relevantNmckKopecks: stats.relevantNmckKopecks,
  closingIn72h: stats.closingSoon,
  citations: stats.citations,
});

export const overviewDto = ({ entries, total }: FeedPage, stats: FeedStats, now: Date) => ({
  generatedAt: now.toISOString(),
  stats: statsDto(stats),
  total,
  items: entries.map((entry) => tenderSummaryDto(entry, now)),
});
