import type { Checklist, Readiness, StoredAnalysis } from '../../modules/analysis/index.ts';
import type { ProcurementLaw, Tender } from '../../modules/ingestion/index.ts';
import type { RelevanceVerdict } from '../../modules/matching/index.ts';
import { compareByRelevance } from '../../modules/matching/index.ts';

export type ReadinessState = Readiness['state'] | 'not_analyzed';

export type ReadinessSummary = Omit<Readiness, 'state'> & { readonly state: ReadinessState };

export type WorkspaceEntry = {
  readonly id: string;
  readonly tender: Tender;
  readonly searchText: string;
  readonly firstRevision: number;
  readonly isRevised: boolean;
  readonly verdict: RelevanceVerdict;
  readonly analysis: StoredAnalysis | undefined;
  readonly checklist: Checklist | undefined;
  readonly readiness: ReadinessSummary;
};

export type RelevantEntry = WorkspaceEntry & {
  readonly verdict: Extract<RelevanceVerdict, { readonly kind: 'relevant' }>;
};

export const feedStates = ['ready', 'gaps', 'manual', 'not_analyzed', 'ineligible'] as const;
export type FeedState = (typeof feedStates)[number];

export const feedSorts = ['score', 'deadline', 'price'] as const;
export type FeedSort = (typeof feedSorts)[number];

export type FeedQuery = {
  readonly law: ProcurementLaw | undefined;
  readonly onlyRelevant: boolean;
  readonly state: FeedState | undefined;
  readonly text: string;
  readonly sort: FeedSort;
  readonly limit: number;
  readonly offset: number;
};

export type FeedPage = { readonly entries: readonly WorkspaceEntry[]; readonly total: number };

export type FeedStats = Readonly<Record<FeedState, number>> & {
  readonly total: number;
  readonly relevant: number;
  readonly relevantNmckKopecks: number;
  readonly closingSoon: number;
  readonly citations: { readonly total: number; readonly verified: number };
};

const closingSoonMs = 72 * 3_600_000;

export const feedStateOf = (entry: WorkspaceEntry): FeedState =>
  entry.verdict.kind === 'ineligible' ? 'ineligible' : entry.readiness.state;

const isRelevant = (entry: WorkspaceEntry): entry is RelevantEntry =>
  entry.verdict.kind === 'relevant';

const deadlineOf = ({ tender }: WorkspaceEntry): number =>
  tender.applicationDeadline?.getTime() ?? Number.POSITIVE_INFINITY;

const passedLast = (
  byDeadline: readonly WorkspaceEntry[],
  now: Date,
): readonly WorkspaceEntry[] => {
  const firstOpen = byDeadline.findIndex((entry) => deadlineOf(entry) >= now.getTime());
  return firstOpen <= 0
    ? byDeadline
    : [...byDeadline.slice(firstOpen), ...byDeadline.slice(0, firstOpen)];
};

const isClosingSoon = (entry: WorkspaceEntry, now: Date): boolean => {
  const left = deadlineOf(entry) - now.getTime();
  return left >= 0 && left < closingSoonMs;
};

const sortedBy = (
  entries: readonly WorkspaceEntry[],
  keyOf: (entry: WorkspaceEntry) => number,
): readonly WorkspaceEntry[] =>
  entries
    .map((entry) => ({ entry, key: keyOf(entry) }))
    .sort((left, right) => (left.key === right.key ? 0 : left.key - right.key))
    .map(({ entry }) => entry);

export class Feed {
  readonly relevant: readonly RelevantEntry[];
  private readonly byScore: readonly WorkspaceEntry[];
  private readonly byId: ReadonlyMap<string, WorkspaceEntry>;
  private readonly orders = new Map<FeedSort, readonly WorkspaceEntry[]>();

  constructor(entries: readonly WorkspaceEntry[]) {
    const ineligible = entries.filter((entry) => !isRelevant(entry));
    this.relevant = entries.filter(isRelevant).sort(compareByRelevance);
    this.byScore = [...this.relevant, ...ineligible.sort(compareByRelevance)];
    this.byId = new Map(entries.map((entry) => [entry.id, entry]));
  }

  find(id: string): WorkspaceEntry | undefined {
    return this.byId.get(id);
  }

  addedSince(revision: number): readonly RelevantEntry[] {
    return this.relevant.filter((entry) => entry.firstRevision > revision);
  }

  nextChangeAt(): number {
    return this.relevant.reduce(
      (earliest, entry) => Math.min(earliest, deadlineOf(entry)),
      Number.POSITIVE_INFINITY,
    );
  }

  private ordered(sort: FeedSort): readonly WorkspaceEntry[] {
    if (sort === 'score') {
      return this.byScore;
    }
    const known = this.orders.get(sort);
    if (known !== undefined) {
      return known;
    }
    const ordered =
      sort === 'deadline'
        ? sortedBy(this.byScore, deadlineOf)
        : sortedBy(this.byScore, (entry) => -(entry.tender.nmck ?? 0));
    this.orders.set(sort, ordered);
    return ordered;
  }

  page(query: FeedQuery, now: Date): FeedPage {
    const { law, onlyRelevant, state, text, sort, limit, offset } = query;
    const ordered = this.ordered(sort);
    const matching = (sort === 'deadline' ? passedLast(ordered, now) : ordered).filter(
      (entry) =>
        (law === undefined || entry.tender.key.law === law) &&
        (!onlyRelevant || isRelevant(entry)) &&
        (state === undefined || feedStateOf(entry) === state) &&
        (text === '' || entry.searchText.includes(text)),
    );
    return { entries: matching.slice(offset, offset + limit), total: matching.length };
  }

  stats(now: Date): FeedStats {
    const counts = { ready: 0, gaps: 0, manual: 0, not_analyzed: 0 };
    const citations = { total: 0, verified: 0 };
    let relevantNmckKopecks = 0;
    let closingSoon = 0;
    for (const entry of this.relevant) {
      const { tender, readiness, analysis } = entry;
      counts[readiness.state] += 1;
      relevantNmckKopecks += tender.nmck ?? 0;
      citations.total += analysis?.report.stats.total ?? 0;
      citations.verified += analysis?.report.stats.verified ?? 0;
      closingSoon += isClosingSoon(entry, now) ? 1 : 0;
    }
    return {
      ...counts,
      citations,
      closingSoon,
      relevantNmckKopecks,
      total: this.byScore.length,
      relevant: this.relevant.length,
      ineligible: this.byScore.length - this.relevant.length,
    };
  }
}
