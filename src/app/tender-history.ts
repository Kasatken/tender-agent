import type { AnalysisRepository, ObligationChanges } from '../modules/analysis/index.ts';
import { compareObligations } from '../modules/analysis/index.ts';
import type { Tender, TenderCatalog, TermChange } from '../modules/ingestion/index.ts';
import { compareTerms } from '../modules/ingestion/index.ts';
import type { DocumentLibrary, TenderDocument } from './document-library.ts';
import type { WorkspaceEntry } from './feed/feed.ts';

export type RevisedObligations = ObligationChanges & {
  readonly previousDocuments: readonly TenderDocument[];
};

export type TenderRevision = {
  readonly version: number;
  readonly publishedAt: Date;
  readonly terms: readonly TermChange[];
  readonly obligations: RevisedObligations | undefined;
};

export type TenderHistoryDeps = {
  readonly catalog: TenderCatalog;
  readonly library: DocumentLibrary;
  readonly analyses: AnalysisRepository;
};

const maxRevisions = 10;

export class TenderHistory {
  private readonly deps: TenderHistoryDeps;

  constructor(deps: TenderHistoryDeps) {
    this.deps = deps;
  }

  async revisionsOf(entry: WorkspaceEntry): Promise<readonly TenderRevision[]> {
    if (!entry.isRevised) {
      return [];
    }
    const versions = await this.deps.catalog.listVersions(entry.id);
    const revisions: TenderRevision[] = [];
    for (const [index, after] of versions.entries()) {
      const before = versions[index - 1];
      if (before !== undefined) {
        const isCurrent = index === versions.length - 1;
        revisions.unshift({
          version: after.key.version,
          publishedAt: after.publishedAt,
          terms: compareTerms(before, after),
          obligations: isCurrent ? await this.obligationsSince(before, entry) : undefined,
        });
      }
    }
    return revisions.slice(0, maxRevisions);
  }

  private async obligationsSince(
    before: Tender,
    entry: WorkspaceEntry,
  ): Promise<RevisedObligations> {
    const { library, analyses } = this.deps;
    const known =
      (await analyses.find({ procurementId: entry.id, contentHash: library.contentKey(before) })) ??
      (await analyses.find({ procurementId: entry.id, contentHash: before.contentHash }));
    const [textBefore, textAfter, previousDocuments] = await Promise.all([
      library.documentation(before),
      library.documentation(entry.tender),
      library.documents(before),
    ]);
    const changes = compareObligations(
      { text: textBefore, analysis: known?.report.analysis },
      { text: textAfter, analysis: entry.analysis?.report.analysis },
    );
    return { ...changes, previousDocuments };
  }
}
