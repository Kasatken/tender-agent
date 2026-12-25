import type { Result } from '../kernel/result.ts';
import type { Logger } from '../kernel/runtime.ts';
import { errorMessage } from '../kernel/runtime.ts';
import type { AnalysisRepository, StoredAnalysis } from '../modules/analysis/index.ts';
import { assessReadiness, buildChecklist } from '../modules/analysis/index.ts';
import type { ClassifierHit } from '../modules/matching/index.ts';
import { assessEligibility, scoreRelevance } from '../modules/matching/index.ts';
import type {
  BotQueries,
  DigestSelection,
  NewTenderQueries,
  NewTenders,
  ReminderTarget,
} from '../modules/notifications/index.ts';
import type {
  CompanyProfile,
  ProfileError,
  ProfileInput,
  ProfileRepository,
} from '../modules/profiles/index.ts';
import { updateProfile } from '../modules/profiles/index.ts';
import { createPacer } from './background/pacer.ts';
import type { DocumentLibrary } from './document-library.ts';
import type { ReadinessSummary, RelevantEntry, WorkspaceEntry } from './feed/feed.ts';
import { Feed } from './feed/feed.ts';
import type { KeywordCoverage } from './feed/keyword-coverage.ts';
import type { IndexedTender, TenderIndex } from './feed/tender-index.ts';
import { relevanceLabel } from './presentation/labels.ts';

export type WorkspaceDeps = {
  readonly tenantId: string;
  readonly index: TenderIndex;
  readonly coverage: KeywordCoverage;
  readonly library: DocumentLibrary;
  readonly profiles: ProfileRepository;
  readonly analyses: AnalysisRepository;
  readonly logger: Logger;
  readonly now: () => Date;
};

type Snapshot = { readonly revision: number; readonly validUntil: number; readonly feed: Feed };

type Eligible = { readonly item: IndexedTender; readonly hits: readonly ClassifierHit[] };

const notAnalyzed: ReadinessSummary = {
  state: 'not_analyzed',
  covered: 0,
  gaps: 0,
  manual: 0,
  unconfirmed: 0,
  unreadPages: 0,
  total: 0,
};

const selectBest = (relevant: readonly RelevantEntry[], maxEntries: number): DigestSelection => ({
  entries: relevant.slice(0, maxEntries).map(({ tender, verdict }) => ({
    title: tender.title,
    nmck: tender.nmck,
    deadline: tender.applicationDeadline,
    score: verdict.score,
    reasons: verdict.reasons.map(relevanceLabel),
    url: tender.sourceUrl,
  })),
  total: relevant.length,
});

export class Workspace implements BotQueries, NewTenderQueries {
  private readonly deps: WorkspaceDeps;
  private snapshot: Snapshot | undefined;
  private building: Promise<Snapshot> | undefined;

  constructor(deps: WorkspaceDeps) {
    this.deps = deps;
  }

  invalidate(): void {
    this.snapshot = undefined;
    this.building = undefined;
  }

  async refresh(): Promise<void> {
    const { snapshot } = this;
    if (snapshot === undefined || this.isExpired(snapshot) || (await this.isBehind(snapshot))) {
      await this.rebuild();
    }
  }

  async profile(): Promise<CompanyProfile> {
    const profile = await this.deps.profiles.load(this.deps.tenantId);
    if (profile === undefined) {
      throw new Error(`Profile for tenant ${this.deps.tenantId} is missing`);
    }
    return profile;
  }

  async saveProfile(
    input: Omit<ProfileInput, 'tenantId'>,
  ): Promise<Result<CompanyProfile, readonly ProfileError[]>> {
    const result = await updateProfile(this.deps.profiles, {
      ...input,
      tenantId: this.deps.tenantId,
    });
    if (result.ok) {
      this.invalidate();
    }
    return result;
  }

  async feed(): Promise<Feed> {
    return (await this.current()).feed;
  }

  async entry(id: string): Promise<WorkspaceEntry | undefined> {
    const entry = (await this.feed()).find(id);
    if (entry === undefined || entry.verdict.kind === 'relevant') {
      return entry;
    }
    return { ...entry, analysis: await this.analysisOf(entry) };
  }

  async digest(maxEntries: number): Promise<DigestSelection> {
    return selectBest((await this.feed()).relevant, maxEntries);
  }

  async newTenders(since: number | undefined, maxEntries: number): Promise<NewTenders> {
    await this.refresh();
    const { feed, revision } = await this.current();
    const added = since === undefined ? [] : feed.addedSince(since);
    return { ...selectBest(added, maxEntries), revision };
  }

  async upcomingDeadlines(): Promise<readonly ReminderTarget[]> {
    const { relevant } = await this.feed();
    return relevant.flatMap(({ id, tender }): ReminderTarget[] =>
      tender.applicationDeadline === undefined
        ? []
        : [{ procurementId: id, title: tender.title, deadline: tender.applicationDeadline }],
    );
  }

  private async current(): Promise<Snapshot> {
    const { snapshot } = this;
    if (snapshot === undefined || this.isExpired(snapshot)) {
      return this.rebuild();
    }
    if (await this.isBehind(snapshot)) {
      this.rebuild().catch((error: unknown) => {
        this.deps.logger.error('feed.rebuild_failed', { message: errorMessage(error) });
      });
    }
    return snapshot;
  }

  private isExpired(snapshot: Snapshot): boolean {
    return this.deps.now().getTime() >= snapshot.validUntil;
  }

  private async isBehind(snapshot: Snapshot): Promise<boolean> {
    const { index } = this.deps;
    return snapshot.revision !== index.revision || (await index.isBehind());
  }

  private rebuild(): Promise<Snapshot> {
    if (this.building !== undefined) {
      return this.building;
    }
    const pending: Promise<Snapshot> = this.build()
      .then((built) => {
        if (this.building === pending) {
          this.snapshot = built;
        }
        return built;
      })
      .finally(() => {
        if (this.building === pending) {
          this.building = undefined;
        }
      });
    this.building = pending;
    return pending;
  }

  private async build(): Promise<Snapshot> {
    const { index, now } = this.deps;
    const startedAt = performance.now();
    await index.catchUp();
    const profile = await this.profile();
    const { revision } = index;
    const moment = now();
    const { eligible, entries } = await this.splitByEligibility(index.all(), profile, moment);
    const pacer = createPacer();
    for (const candidate of eligible) {
      entries.push(await this.assess(candidate, profile, moment));
      if (pacer.isDue()) {
        await pacer.pause();
      }
    }
    const feed = new Feed(entries);
    this.deps.logger.info('feed.rebuilt', {
      tenders: entries.length,
      relevant: feed.relevant.length,
      durationMs: Math.round(performance.now() - startedAt),
    });
    return { revision, validUntil: feed.nextChangeAt(), feed };
  }

  private async splitByEligibility(
    items: readonly IndexedTender[],
    profile: CompanyProfile,
    now: Date,
  ): Promise<{ readonly eligible: readonly Eligible[]; readonly entries: WorkspaceEntry[] }> {
    const eligible: Eligible[] = [];
    const entries: WorkspaceEntry[] = [];
    const pacer = createPacer();
    for (const item of items) {
      const { failures, hits } = assessEligibility(item.tender, profile, now);
      if (failures.length === 0) {
        eligible.push({ item, hits });
      } else {
        entries.push({
          ...item,
          verdict: { kind: 'ineligible', failures },
          analysis: undefined,
          checklist: undefined,
          readiness: notAnalyzed,
        });
      }
      if (pacer.isDue()) {
        await pacer.pause();
      }
    }
    return { eligible, entries };
  }

  private async assess(
    { item, hits }: Eligible,
    profile: CompanyProfile,
    now: Date,
  ): Promise<WorkspaceEntry> {
    const { tender } = item;
    const { coverage, library } = this.deps;
    const textRank = await coverage.of(tender, library.contentKey(tender), profile.keywords);
    const verdict = scoreRelevance(tender, profile, hits, { textRank, vectorSimilarity: 0 });
    const analysis = await this.analysisOf(item);
    if (analysis === undefined) {
      return { ...item, verdict, analysis, checklist: undefined, readiness: notAnalyzed };
    }
    const { report, malformedMandatory } = analysis;
    const checklist = buildChecklist(report.analysis, profile, tender.applicationDeadline, now);
    const unreadPages = await library.unreadPages(tender);
    const readiness = assessReadiness(checklist, report, { malformedMandatory, unreadPages });
    return { ...item, verdict, analysis, checklist, readiness };
  }

  private analysisOf({ id, tender }: IndexedTender): Promise<StoredAnalysis | undefined> {
    const contentHash = this.deps.library.contentKey(tender);
    return this.deps.analyses.find({ procurementId: id, contentHash });
  }
}
