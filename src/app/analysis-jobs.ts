import type { Logger } from '../kernel/runtime.ts';
import { errorMessage } from '../kernel/runtime.ts';
import type {
  AnalysisFailure,
  AnalysisLimits,
  AnalysisModel,
  AnalysisRepository,
  AnalyzedContent,
  SpendLedger,
} from '../modules/analysis/index.ts';
import {
  analyzeDocuments,
  cacheKeyMaterial,
  draftSchemaVersion,
  promptVersion,
} from '../modules/analysis/index.ts';
import type { DocumentLibrary } from './document-library.ts';
import type { WorkspaceEntry } from './feed/feed.ts';
import { analysisFailureMessage } from './presentation/labels.ts';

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
  readonly repository: AnalysisRepository;
  readonly ledger: SpendLedger;
  readonly limits: AnalysisLimits;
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
  private readonly queue: WorkspaceEntry[] = [];
  private readonly running = new Set<Promise<void>>();

  constructor(deps: AnalysisJobsDeps) {
    this.deps = deps;
  }

  get modelName(): string {
    return this.deps.model.name;
  }

  status(procurementId: string): JobState {
    return this.states.get(procurementId) ?? idle;
  }

  async start(entry: WorkspaceEntry): Promise<StartResult> {
    const { state } = this.status(entry.id);
    if (state === 'queued' || state === 'running') {
      return { kind: 'already_running' };
    }
    this.states.set(entry.id, { state: 'queued' });
    if (await this.isDone(this.contentOf(entry), entry.id)) {
      this.states.delete(entry.id);
      return { kind: 'already_done' };
    }
    this.queue.push(entry);
    this.drain();
    return { kind: 'started' };
  }

  async settled(): Promise<void> {
    while (this.running.size > 0) {
      await Promise.all(this.running);
    }
  }

  private contentOf({ id, tender }: WorkspaceEntry): AnalyzedContent {
    return { procurementId: id, contentHash: this.deps.library.contentKey(tender) };
  }

  private fingerprint({ contentHash }: AnalyzedContent): string {
    return cacheKeyMaterial({
      promptVersion,
      schemaVersion: draftSchemaVersion,
      model: this.deps.model.name,
      contentHashes: [contentHash],
    });
  }

  private async isDone(content: AnalyzedContent, id: string): Promise<boolean> {
    try {
      const known = await this.deps.repository.find(content);
      return (
        known?.source.kind === 'model' && known.source.fingerprint === this.fingerprint(content)
      );
    } catch (error) {
      this.states.delete(id);
      throw error;
    }
  }

  private drain(): void {
    while (this.running.size < this.deps.maxParallel) {
      const entry = this.queue.shift();
      if (entry === undefined) {
        return;
      }
      const task: Promise<void> = this.run(entry).finally(() => {
        this.running.delete(task);
        this.drain();
      });
      this.running.add(task);
    }
  }

  private fail(entry: WorkspaceEntry, failure: AnalysisFailure): void {
    this.states.set(entry.id, { state: 'failed', message: analysisFailureMessage(failure) });
    this.deps.logger.warn('analysis.failed', { procurementId: entry.id, kind: failure.kind });
  }

  private async run(entry: WorkspaceEntry): Promise<void> {
    const { deps } = this;
    if (deps.signal.aborted) {
      this.states.delete(entry.id);
      return;
    }
    this.states.set(entry.id, { state: 'running' });
    deps.logger.info('analysis.started', { procurementId: entry.id, model: deps.model.name });
    try {
      const content = this.contentOf(entry);
      const result = await analyzeDocuments({
        purpose: entry.id,
        model: deps.model,
        pages: await deps.library.pages(entry.tender),
        ledger: deps.ledger,
        limits: deps.limits,
        signal: deps.signal,
      });
      if (!result.ok) {
        this.fail(entry, result.error);
        return;
      }
      const { report, usage, costMicros, model, dropped, droppedMandatory } = result.value;
      await deps.repository.save(content, {
        report,
        malformedMandatory: droppedMandatory,
        source: {
          kind: 'model',
          model,
          costMicros,
          analyzedAt: deps.now(),
          fingerprint: this.fingerprint(content),
        },
      });
      deps.onAnalyzed();
      this.states.delete(entry.id);
      deps.logger.info('analysis.finished', {
        procurementId: entry.id,
        model,
        costMicros,
        ...usage,
        citationsVerified: report.stats.verified,
        citationsTotal: report.stats.total,
        malformed: dropped,
      });
    } catch (error) {
      this.states.set(entry.id, { state: 'failed', message: 'Внутренняя ошибка анализа' });
      deps.logger.error('analysis.crashed', {
        procurementId: entry.id,
        message: errorMessage(error),
      });
    }
  }
}
