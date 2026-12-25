import type { Logger } from '../kernel/runtime.ts';
import type { LawSyncReport } from '../modules/ingestion/index.ts';

export type TenderPipeline = () => Promise<readonly LawSyncReport[]>;

export type UpdateStatus = {
  readonly lastSuccessAt: Date | undefined;
  readonly lastFailure: { readonly at: Date; readonly kind: string } | undefined;
};

export type TenderUpdatesDeps = {
  readonly pipeline: TenderPipeline;
  readonly onChanged: () => Promise<void>;
  readonly logger: Logger;
  readonly now: () => Date;
};

export class TenderUpdates {
  private readonly deps: TenderUpdatesDeps;
  private current: UpdateStatus = { lastSuccessAt: undefined, lastFailure: undefined };

  constructor(deps: TenderUpdatesDeps) {
    this.deps = deps;
  }

  status(): UpdateStatus {
    return this.current;
  }

  async run(): Promise<void> {
    const { pipeline, onChanged, logger, now } = this.deps;
    let reports: readonly LawSyncReport[];
    try {
      reports = await pipeline();
    } catch (error) {
      this.current = { ...this.current, lastFailure: { at: now(), kind: 'pipeline.crashed' } };
      throw error;
    }
    const failure = reports.find((report) => report.failure !== undefined)?.failure;
    this.current =
      failure === undefined
        ? { lastSuccessAt: now(), lastFailure: undefined }
        : { ...this.current, lastFailure: { at: now(), kind: failure.kind } };
    for (const { law, inserted, updated, unchanged, failure: error } of reports) {
      const fields = { law, inserted, updated, unchanged };
      if (error === undefined) {
        logger.info('ingestion.synced', fields);
      } else {
        logger.warn('ingestion.interrupted', { ...fields, kind: error.kind });
      }
    }
    if (reports.some((report) => report.inserted + report.updated > 0)) {
      await onChanged();
    }
  }
}
