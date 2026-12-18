import type {
  AnalysisFailure,
  AnalysisLimits,
  AnalysisModel,
  CostBudget,
} from '../modules/analysis/index.ts';
import {
  analyzeDocuments,
  cacheKeyMaterial,
  draftSchemaVersion,
  promptVersion,
  remainingMicros,
} from '../modules/analysis/index.ts';
import type { Logger } from '../modules/notifications/index.ts';
import { analysisFailureMessage } from './presentation/labels.ts';
import type { DocumentLibrary, StoredAnalysis, WorkspaceEntry } from './workspace.ts';

export type JobState =
  | { readonly state: 'idle' }
  | { readonly state: 'queued' }
  | { readonly state: 'running' }
  | { readonly state: 'failed'; readonly message: string };

export type StartResult =
  | { readonly kind: 'started' }
  | { readonly kind: 'already_running' }
  | { readonly kind: 'already_done' };

export type AnalysisJobsDeps = {
  readonly model: AnalysisModel;
  readonly library: DocumentLibrary;
  readonly store: Map<string, StoredAnalysis>;
  readonly limits: AnalysisLimits;
  readonly totalBudgetMicros: number;
  readonly maxParallel: number;
  readonly onAnalyzed: () => void;
  readonly logger: Logger;
  readonly signal: AbortSignal;
  readonly now: () => Date;
};

const idle: JobState = { state: 'idle' };

export class AnalysisJobs {
  private readonly deps: AnalysisJobsDeps;
  private readonly states = new Map<string, JobState>();
  private readonly cache = new Map<string, StoredAnalysis>();
  private readonly queue: (() => Promise<void>)[] = [];
  private active = 0;
  private budget: CostBudget;

  constructor(deps: AnalysisJobsDeps) {
    this.deps = deps;
    this.budget = { limitMicros: deps.totalBudgetMicros, spentMicros: 0 };
  }

  get modelName(): string {
    return this.deps.model.name;
  }

  spending(): { readonly spentMicros: number; readonly limitMicros: number } {
    return { spentMicros: this.budget.spentMicros, limitMicros: this.budget.limitMicros };
  }

  remainingMicros(): number {
    return remainingMicros(this.budget);
  }

  status(procurementId: string): JobState {
    return this.states.get(procurementId) ?? idle;
  }

  private cacheKey(entry: WorkspaceEntry): string {
    return cacheKeyMaterial({
      promptVersion,
      schemaVersion: draftSchemaVersion,
      model: this.deps.model.name,
      contentHashes: [entry.tender.contentHash],
    });
  }

  start(entry: WorkspaceEntry): StartResult {
    const current = this.status(entry.id).state;
    if (current === 'queued' || current === 'running') {
      return { kind: 'already_running' };
    }
    const cached = this.cache.get(this.cacheKey(entry));
    if (cached !== undefined) {
      this.deps.store.set(entry.id, cached);
      this.states.delete(entry.id);
      this.deps.onAnalyzed();
      return { kind: 'already_done' };
    }
    this.states.set(entry.id, { state: 'queued' });
    this.queue.push(() => this.run(entry));
    this.drain();
    return { kind: 'started' };
  }

  private drain(): void {
    while (this.active < this.deps.maxParallel && this.queue.length > 0) {
      const task = this.queue.shift();
      if (task === undefined) {
        return;
      }
      this.active += 1;
      void task().finally(() => {
        this.active -= 1;
        this.drain();
      });
    }
  }

  private fail(entry: WorkspaceEntry, failure: AnalysisFailure): void {
    this.states.set(entry.id, { state: 'failed', message: analysisFailureMessage(failure) });
    this.deps.logger.warn('analysis.failed', { procurementId: entry.id, kind: failure.kind });
  }

  private async run(entry: WorkspaceEntry): Promise<void> {
    if (this.deps.signal.aborted) {
      this.states.delete(entry.id);
      return;
    }
    this.states.set(entry.id, { state: 'running' });
    this.deps.logger.info('analysis.started', {
      procurementId: entry.id,
      model: this.deps.model.name,
    });
    try {
      const run = await analyzeDocuments({
        model: this.deps.model,
        pages: this.deps.library.pages(entry.tender),
        budget: this.budget,
        limits: this.deps.limits,
        signal: this.deps.signal,
      });
      this.budget = run.budget;
      if (!run.result.ok) {
        this.fail(entry, run.result.error);
        return;
      }
      const { report, usage, model, droppedMandatory } = run.result.value;
      const stored: StoredAnalysis = {
        report,
        malformedMandatory: droppedMandatory,
        source: { kind: 'model', model, costMicros: usage.costMicros, analyzedAt: this.deps.now() },
      };
      this.cache.set(this.cacheKey(entry), stored);
      this.deps.store.set(entry.id, stored);
      this.states.delete(entry.id);
      this.deps.onAnalyzed();
      this.deps.logger.info('analysis.finished', {
        procurementId: entry.id,
        model,
        costMicros: usage.costMicros,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        citationsVerified: report.stats.verified,
        citationsTotal: report.stats.total,
        malformed: run.result.value.dropped,
      });
    } catch (error) {
      this.states.set(entry.id, { state: 'failed', message: 'Внутренняя ошибка анализа' });
      this.deps.logger.error('analysis.crashed', {
        procurementId: entry.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
