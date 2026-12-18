import { OpenRouterModel } from '../modules/analysis/adapters/openrouter-model.ts';
import type { AnalysisDraft } from '../modules/analysis/index.ts';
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
import { AnalysisJobs } from './analysis-jobs.ts';
import type { AppConfig, OpenRouterConfig } from './config.ts';
import { buildDemoDataset } from './demo/dataset.ts';
import { createDocumentLibrary } from './document-library.ts';
import type { DocumentLibrary, StoredAnalysis } from './workspace.ts';
import { Workspace } from './workspace.ts';

export type VerificationTotals = { readonly total: number; readonly verified: number };

export type Application = {
  readonly workspace: Workspace;
  readonly library: DocumentLibrary;
  readonly verification: VerificationTotals;
  readonly analysisJobs: AnalysisJobs | undefined;
};

export type ApplicationOptions = {
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
};

const quoteOptions = { minChars: 20 };
const ingestBatchSize = 500;
const rankingCacheTtlMs = 30_000;
const modelRequestTimeoutMs = 180_000;
const maxModelInputChars = 400_000;
const maxParallelAnalyses = 2;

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
): { analyses: Map<string, StoredAnalysis>; totals: VerificationTotals } => {
  const analyses = new Map<string, StoredAnalysis>();
  let total = 0;
  let verified = 0;
  for (const [procurementId, draft] of drafts) {
    const report = verifyAnalysis(draft, library.pageText, quoteOptions);
    analyses.set(procurementId, { report, malformedMandatory: 0, source: { kind: 'demo' } });
    total += report.stats.total;
    verified += report.stats.verified;
  }
  return { analyses, totals: { total, verified } };
};

type JobWiring = {
  readonly settings: OpenRouterConfig;
  readonly library: DocumentLibrary;
  readonly analyses: Map<string, StoredAnalysis>;
  readonly onAnalyzed: () => void;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly options: ApplicationOptions;
};

const createAnalysisJobs = (wiring: JobWiring): AnalysisJobs => {
  const { settings, options } = wiring;
  const fetchImpl = options.fetch ?? fetch;
  const model = new OpenRouterModel({
    apiKey: settings.apiKey,
    model: settings.model,
    baseUrl: settings.baseUrl,
    zeroDataRetention: settings.zeroDataRetention,
    maxOutputTokens: settings.maxOutputTokens,
    requestTimeoutMs: modelRequestTimeoutMs,
    fetch: (url, init) => fetchImpl(url, init),
  });
  return new AnalysisJobs({
    model,
    library: wiring.library,
    store: wiring.analyses,
    limits: {
      maxCostPerTenderMicros: settings.maxCostPerTenderMicros,
      maxInputChars: maxModelInputChars,
      quote: quoteOptions,
    },
    totalBudgetMicros: settings.maxCostTotalMicros,
    maxParallel: maxParallelAnalyses,
    onAnalyzed: wiring.onAnalyzed,
    logger: wiring.logger,
    signal: options.signal ?? new AbortController().signal,
    now: wiring.now,
  });
};

export const createApplication = async (
  config: AppConfig,
  now: () => Date,
  logger: Logger,
  options: ApplicationOptions = {},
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
  const { analyses, totals } = verifyDrafts(dataset.drafts, library);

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
    analyses,
    library,
    now,
    cacheTtlMs: rankingCacheTtlMs,
  });
  const analysisJobs =
    config.openRouter === undefined
      ? undefined
      : createAnalysisJobs({
          settings: config.openRouter,
          library,
          analyses,
          onAnalyzed: () => workspace.invalidate(),
          logger,
          now,
          options,
        });
  if (analysisJobs !== undefined) {
    logger.info('analysis.model_enabled', { model: analysisJobs.modelName });
  }
  return { workspace, library, verification: totals, analysisJobs };
};
