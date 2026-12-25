import { Worker } from 'node:worker_threads';
import type { Result } from '../../../kernel/result.ts';
import { err } from '../../../kernel/result.ts';
import type { TextExtractor } from '../application/ports.ts';
import type { ExtractedText, ExtractionError, ExtractionLimits } from '../domain/extracted-text.ts';
import type { ExtractionTask } from './extraction-worker.ts';

export type WorkerExtractorOptions = {
  readonly limits: ExtractionLimits;
  readonly timeoutMs: number;
  readonly maxParallel: number;
  readonly maxHeapMb: number;
};

type Extraction = Result<ExtractedText, ExtractionError>;

export const defaultExtractorOptions: WorkerExtractorOptions = {
  limits: { maxFileBytes: 20 * 1024 * 1024, maxPages: 1000, maxChars: 3_000_000 },
  timeoutMs: 60_000,
  maxParallel: 2,
  maxHeapMb: 512,
};

const workerFile = new URL('./extraction-worker.ts', import.meta.url);

export class WorkerTextExtractor implements TextExtractor {
  private readonly options: WorkerExtractorOptions;
  private readonly waiting: (() => void)[] = [];
  private running = 0;

  constructor(options: Partial<WorkerExtractorOptions> = {}) {
    this.options = { ...defaultExtractorOptions, ...options };
  }

  async extract(file: Uint8Array): Promise<Extraction> {
    if (file.length > this.options.limits.maxFileBytes) {
      return err({ kind: 'extraction.too_large' });
    }
    await this.takeTurn();
    try {
      return await this.runWorker(file);
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }

  private async takeTurn(): Promise<void> {
    while (this.running >= this.options.maxParallel) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.running += 1;
  }

  private runWorker(file: Uint8Array): Promise<Extraction> {
    const { limits, timeoutMs, maxHeapMb } = this.options;
    const workerData: ExtractionTask = { file, limits };
    return new Promise((resolve) => {
      const worker = new Worker(workerFile, {
        workerData,
        env: {},
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: maxHeapMb },
      });
      const finish = (result: Extraction): void => {
        clearTimeout(deadline);
        resolve(result);
        void worker.terminate();
      };
      const deadline = setTimeout(() => finish(err({ kind: 'extraction.timed_out' })), timeoutMs);
      worker.once('message', finish);
      worker.once('error', () => finish(err({ kind: 'extraction.damaged' })));
      worker.once('exit', () => finish(err({ kind: 'extraction.damaged' })));
    });
  }
}
