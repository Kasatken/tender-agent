import type { AnalysisDraft, VerificationReport } from '../modules/analysis/index.ts';
import { verifyAnalysis } from '../modules/analysis/index.ts';
import { FixtureTenderSource } from '../modules/ingestion/adapters/fixture-tender-source.ts';
import { MemoryTenderStore } from '../modules/ingestion/adapters/memory-tender-store.ts';
import type { ProcurementLaw, TenderSource, TenderStore } from '../modules/ingestion/index.ts';
import { ingestBatch, procurementLaws } from '../modules/ingestion/index.ts';
import type { Logger } from '../modules/notifications/index.ts';
import { JsonFileProfileStore } from '../modules/profiles/adapters/json-file-profile-store.ts';
import { MemoryProfileStore } from '../modules/profiles/adapters/memory-profile-store.ts';
import type { ProfileInput, ProfileRepository } from '../modules/profiles/index.ts';
import { updateProfile } from '../modules/profiles/index.ts';
import type { AppConfig } from './config.ts';
import { buildDemoDataset } from './demo/dataset.ts';
import { createDocumentLibrary } from './document-library.ts';
import type { DocumentLibrary } from './workspace.ts';
import { Workspace } from './workspace.ts';

export type VerificationTotals = { readonly total: number; readonly verified: number };

export type Application = {
  readonly workspace: Workspace;
  readonly library: DocumentLibrary;
  readonly verification: VerificationTotals;
};

const quoteOptions = { minChars: 20 };
const ingestBatchSize = 500;
const rankingCacheTtlMs = 30_000;

const ingestEverything = async (
  source: TenderSource,
  store: TenderStore,
  law: ProcurementLaw,
): Promise<void> => {
  let exhausted = false;
  while (!exhausted) {
    const result = await ingestBatch(source, store, { law, batchSize: ingestBatchSize });
    if (!result.ok) {
      throw new Error(`Ingestion of ${law} failed: ${result.error.kind}`);
    }
    exhausted = result.value.exhausted;
  }
};

const createProfileRepository = (config: AppConfig): ProfileRepository =>
  config.dataDir === undefined
    ? new MemoryProfileStore()
    : new JsonFileProfileStore(config.dataDir);

const seedProfileIfMissing = async (
  profiles: ProfileRepository,
  seed: ProfileInput,
): Promise<void> => {
  if ((await profiles.load(seed.tenantId)) !== undefined) {
    return;
  }
  const seeded = await updateProfile(profiles, seed);
  if (!seeded.ok) {
    const kinds = seeded.error.map((error) => error.kind).join(', ');
    throw new Error(`Demo profile is invalid: ${kinds}`);
  }
};

const verifyDrafts = (
  drafts: ReadonlyMap<string, AnalysisDraft>,
  library: DocumentLibrary,
): { reports: Map<string, VerificationReport>; totals: VerificationTotals } => {
  const reports = new Map<string, VerificationReport>();
  let total = 0;
  let verified = 0;
  for (const [procurementId, draft] of drafts) {
    const report = verifyAnalysis(draft, library.pageText, quoteOptions);
    reports.set(procurementId, report);
    total += report.stats.total;
    verified += report.stats.verified;
  }
  return { reports, totals: { total, verified } };
};

export const createApplication = async (
  config: AppConfig,
  now: () => Date,
  logger: Logger,
): Promise<Application> => {
  const dataset = buildDemoDataset(config.tenantId, now());

  const store = new MemoryTenderStore();
  const source = new FixtureTenderSource('demo', dataset.tenders);
  for (const law of procurementLaws) {
    await ingestEverything(source, store, law);
  }

  const profiles = createProfileRepository(config);
  await seedProfileIfMissing(profiles, dataset.profile);

  const library = createDocumentLibrary(dataset.documents);
  const { reports, totals } = verifyDrafts(dataset.drafts, library);

  logger.info('app.bootstrapped', {
    tenders: (await store.listCurrent()).length,
    outboxEvents: store.drainOutbox().length,
    citationsTotal: totals.total,
    citationsVerified: totals.verified,
  });

  const workspace = new Workspace({
    tenantId: config.tenantId,
    catalog: store,
    profiles,
    reports,
    library,
    now,
    cacheTtlMs: rankingCacheTtlMs,
  });
  return { workspace, library, verification: totals };
};
