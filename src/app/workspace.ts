import type { Result } from '../kernel/result.ts';
import type { Checklist, VerificationReport } from '../modules/analysis/index.ts';
import { buildChecklist } from '../modules/analysis/index.ts';
import type { Tender, TenderCatalog } from '../modules/ingestion/index.ts';
import { procurementId } from '../modules/ingestion/index.ts';
import type { RelevanceVerdict } from '../modules/matching/index.ts';
import { rankTenders, termCoverage } from '../modules/matching/index.ts';
import type { BotQueries, DigestEntry, ReminderTarget } from '../modules/notifications/index.ts';
import type {
  CompanyProfile,
  ProfileError,
  ProfileInput,
  ProfileRepository,
} from '../modules/profiles/index.ts';
import { updateProfile } from '../modules/profiles/index.ts';
import { relevanceLabel } from './presentation/labels.ts';

export type ReadinessState = 'ready' | 'gaps' | 'manual' | 'not_analyzed';

export type ReadinessSummary = {
  readonly state: ReadinessState;
  readonly covered: number;
  readonly gaps: number;
  readonly manual: number;
  readonly total: number;
};

export type WorkspaceEntry = {
  readonly id: string;
  readonly tender: Tender;
  readonly verdict: RelevanceVerdict;
  readonly report: VerificationReport | undefined;
  readonly checklist: Checklist | undefined;
  readonly readiness: ReadinessSummary;
};

export type DocumentLibrary = {
  readonly documentName: (documentId: string) => string | undefined;
  readonly pageText: (documentId: string, page: number) => string | undefined;
  readonly fullText: (tender: Tender) => string;
};

export type WorkspaceDeps = {
  readonly tenantId: string;
  readonly catalog: TenderCatalog;
  readonly profiles: ProfileRepository;
  readonly reports: ReadonlyMap<string, VerificationReport>;
  readonly library: DocumentLibrary;
  readonly now: () => Date;
  readonly cacheTtlMs: number;
};

type Snapshot = {
  readonly builtAt: number;
  readonly profile: CompanyProfile;
  readonly entries: readonly WorkspaceEntry[];
  readonly byId: ReadonlyMap<string, WorkspaceEntry>;
};

const summarize = (checklist: Checklist | undefined): ReadinessSummary => {
  if (checklist === undefined) {
    return { state: 'not_analyzed', covered: 0, gaps: 0, manual: 0, total: 0 };
  }
  const covered = checklist.items.filter((item) => item.status === 'covered').length;
  const manual = checklist.items.filter((item) => item.status === 'manual_check').length;
  const gaps = checklist.gaps.length;
  const state: ReadinessState = gaps > 0 ? 'gaps' : manual > 0 ? 'manual' : 'ready';
  return { state, covered, gaps, manual, total: checklist.items.length };
};

export class Workspace implements BotQueries {
  private readonly deps: WorkspaceDeps;
  private snapshot: Snapshot | undefined;
  private building: Promise<Snapshot> | undefined;
  private generation = 0;

  constructor(deps: WorkspaceDeps) {
    this.deps = deps;
  }

  invalidate(): void {
    this.generation += 1;
    this.snapshot = undefined;
    this.building = undefined;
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

  async entries(): Promise<readonly WorkspaceEntry[]> {
    return (await this.current()).entries;
  }

  async entry(id: string): Promise<WorkspaceEntry | undefined> {
    return (await this.current()).byId.get(id);
  }

  async digest(): Promise<readonly DigestEntry[]> {
    const entries = await this.entries();
    return entries.flatMap((entry): DigestEntry[] =>
      entry.verdict.kind === 'relevant'
        ? [
            {
              title: entry.tender.title,
              nmck: entry.tender.nmck,
              deadline: entry.tender.applicationDeadline,
              score: entry.verdict.score,
              reasons: entry.verdict.reasons.map(relevanceLabel),
              url: entry.tender.sourceUrl,
            },
          ]
        : [],
    );
  }

  async upcomingDeadlines(): Promise<readonly ReminderTarget[]> {
    const entries = await this.entries();
    return entries.flatMap((entry): ReminderTarget[] =>
      entry.verdict.kind === 'relevant' && entry.tender.applicationDeadline !== undefined
        ? [
            {
              procurementId: entry.id,
              title: entry.tender.title,
              deadline: entry.tender.applicationDeadline,
            },
          ]
        : [],
    );
  }

  private async current(): Promise<Snapshot> {
    const now = this.deps.now();
    const cached = this.snapshot;
    if (cached !== undefined && now.getTime() - cached.builtAt < this.deps.cacheTtlMs) {
      return cached;
    }
    if (this.building === undefined) {
      const generation = this.generation;
      const pending: Promise<Snapshot> = this.build(now)
        .then((built) => {
          if (generation === this.generation) {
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
    }
    return this.building;
  }

  private async build(now: Date): Promise<Snapshot> {
    const [profile, tenders] = await Promise.all([this.profile(), this.deps.catalog.listCurrent()]);
    const ranked = rankTenders(
      tenders,
      profile,
      (tender) => ({
        textRank: termCoverage(profile.keywords, this.deps.library.fullText(tender)),
        vectorSimilarity: 0,
      }),
      now,
    );
    const entries = ranked.map(({ tender, verdict }): WorkspaceEntry => {
      const id = procurementId(tender.key);
      const report = this.deps.reports.get(id);
      const checklist =
        report === undefined || verdict.kind === 'ineligible'
          ? undefined
          : buildChecklist(report.analysis, profile, tender.applicationDeadline, now);
      return { id, tender, verdict, report, checklist, readiness: summarize(checklist) };
    });
    return {
      builtAt: now.getTime(),
      profile,
      entries,
      byId: new Map(entries.map((entry) => [entry.id, entry])),
    };
  }
}
