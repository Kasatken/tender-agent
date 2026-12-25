import type { Logger } from '../kernel/runtime.ts';
import { OpenRouterModel } from '../modules/analysis/adapters/openrouter-model.ts';
import { WorkerTextExtractor } from '../modules/documents/adapters/worker-text-extractor.ts';
import type { JournalPositions, ReminderLog } from '../modules/notifications/index.ts';
import type { ProfileInput, ProfileRepository } from '../modules/profiles/index.ts';
import { updateProfile } from '../modules/profiles/index.ts';
import { AnalysisJobs } from './analysis-jobs.ts';
import { Attachments } from './attachments.ts';
import { sleep } from './background/periodic.ts';
import type { AppConfig, OpenRouterConfig } from './config.ts';
import { demoProfile } from './demo/demo-profile.ts';
import { createDemoPipeline } from './demo/pipeline.ts';
import { DocumentLibrary } from './document-library.ts';
import { KeywordCoverage } from './feed/keyword-coverage.ts';
import { TenderIndex } from './feed/tender-index.ts';
import type { Storage } from './storage.ts';
import { openStorage } from './storage.ts';
import { TenderHistory } from './tender-history.ts';
import { TenderUpdates } from './tender-updates.ts';
import { Workspace } from './workspace.ts';

export type Application = {
  readonly workspace: Workspace;
  readonly library: DocumentLibrary;
  readonly attachments: Attachments;
  readonly history: TenderHistory;
  readonly updates: TenderUpdates;
  readonly reminders: ReminderLog;
  readonly journalPositions: JournalPositions;
  readonly analysisJobs: AnalysisJobs | undefined;
  readonly close: () => Promise<void>;
};

export type ApplicationOptions = {
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
};

type Runtime = {
  readonly now: () => Date;
  readonly logger: Logger;
  readonly signal: AbortSignal;
  readonly fetch: typeof fetch;
};

const quoteOptions = { minChars: 20 };
const spendWindowMs = 30 * 24 * 3_600_000;
const modelRequestTimeoutMs = 180_000;
const maxModelInputChars = 400_000;
const maxParallelAnalyses = 2;
const syncPolicy = {
  batchSize: 500,
  maxBatches: 1000,
  batchPauseMs: 0,
  maxAttempts: 5,
  baseDelayMs: 2000,
  maxDelayMs: 60_000,
};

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

const createAnalysisJobs = (
  settings: OpenRouterConfig,
  storage: Storage,
  library: DocumentLibrary,
  workspace: Workspace,
  runtime: Runtime,
): AnalysisJobs => {
  const model = new OpenRouterModel({
    apiKey: settings.apiKey,
    model: settings.model,
    baseUrl: settings.baseUrl,
    zeroDataRetention: settings.zeroDataRetention,
    maxOutputTokens: settings.maxOutputTokens,
    requestTimeoutMs: modelRequestTimeoutMs,
    fetch: (url, init) => runtime.fetch(url, init),
  });
  runtime.logger.info('analysis.model_enabled', { model: model.name });
  return new AnalysisJobs({
    model,
    library,
    repository: storage.analyses,
    ledger: storage.spendLedger({
      limitMicros: settings.maxCostTotalMicros,
      windowMs: spendWindowMs,
    }),
    limits: {
      maxCostPerTenderMicros: settings.maxCostPerTenderMicros,
      maxInputChars: maxModelInputChars,
      quote: quoteOptions,
    },
    maxParallel: maxParallelAnalyses,
    onAnalyzed: () => workspace.invalidate(),
    logger: runtime.logger,
    signal: runtime.signal,
    now: runtime.now,
  });
};

export const createApplication = async (
  config: AppConfig,
  now: () => Date,
  logger: Logger,
  options: ApplicationOptions = {},
): Promise<Application> => {
  const runtime: Runtime = {
    now,
    logger,
    signal: options.signal ?? new AbortController().signal,
    fetch: options.fetch ?? fetch,
  };
  const storage = openStorage(config.dataDir, now);
  await seedProfileIfMissing(storage.profiles, demoProfile(config.tenantId, now()));

  const library = await DocumentLibrary.open(storage.documents);
  const workspace = new Workspace({
    tenantId: config.tenantId,
    index: new TenderIndex(storage.tenders),
    coverage: new KeywordCoverage((tender) => library.searchableText(tender)),
    library,
    profiles: storage.profiles,
    analyses: storage.analyses,
    logger,
    now,
  });
  const updates = new TenderUpdates({
    pipeline: createDemoPipeline({
      tenderCount: config.demoTenders,
      tenders: storage.tenders,
      documents: storage.documents,
      analyses: storage.analyses,
      quote: quoteOptions,
      policy: syncPolicy,
      sleep,
      signal: runtime.signal,
      now,
    }),
    onChanged: () => workspace.refresh(),
    logger,
    now,
  });
  await updates.run();

  const analysisJobs =
    config.openRouter === undefined
      ? undefined
      : createAnalysisJobs(config.openRouter, storage, library, workspace, runtime);
  return {
    workspace,
    library,
    attachments: new Attachments({
      library,
      extractor: new WorkerTextExtractor(),
      onChanged: () => workspace.invalidate(),
      logger,
    }),
    history: new TenderHistory({ catalog: storage.tenders, library, analyses: storage.analyses }),
    updates,
    reminders: storage.reminders,
    journalPositions: storage.journalPositions,
    analysisJobs,
    close: async () => {
      await analysisJobs?.settled();
      storage.close();
    },
  };
};
