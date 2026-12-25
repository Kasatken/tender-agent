import { createHash } from 'node:crypto';
import type { Sleep } from '../../kernel/runtime.ts';
import type { AnalysisRepository, QuoteOptions } from '../../modules/analysis/index.ts';
import { verifyAnalysis } from '../../modules/analysis/index.ts';
import type { DocumentTextStore } from '../../modules/documents/index.ts';
import { FixtureTenderSource } from '../../modules/ingestion/adapters/fixture-tender-source.ts';
import type { SyncPolicy, Tender, TenderStore } from '../../modules/ingestion/index.ts';
import {
  procurementId,
  procurementLaws,
  syncTenders,
  tenderKeyId,
} from '../../modules/ingestion/index.ts';
import type { TenderPipeline } from '../tender-updates.ts';
import type { DemoDataset } from './dataset.ts';
import { buildDemoDataset } from './dataset.ts';
import { moscowParts } from './moscow-time.ts';

export type DemoPipelineDeps = {
  readonly tenderCount: number;
  readonly tenders: TenderStore;
  readonly documents: DocumentTextStore;
  readonly analyses: AnalysisRepository;
  readonly quote: QuoteOptions;
  readonly policy: SyncPolicy;
  readonly sleep: Sleep;
  readonly signal: AbortSignal;
  readonly now: () => Date;
};

const saveMissingAnalyses = async (
  { tenders, documents, drafts }: DemoDataset,
  { analyses, quote }: DemoPipelineDeps,
): Promise<void> => {
  const pages = new Map(documents.map((document) => [document.documentId, document.pages]));
  for (const tender of tenders) {
    const content = { procurementId: procurementId(tender.key), contentHash: tender.contentHash };
    const draft = drafts.get(tenderKeyId(tender.key));
    if (draft === undefined || (await analyses.find(content)) !== undefined) {
      continue;
    }
    await analyses.save(content, {
      report: verifyAnalysis(draft, (documentId, page) => pages.get(documentId)?.[page - 1], quote),
      malformedMandatory: 0,
      source: { kind: 'demo' },
    });
  }
};

const sourceNameFor = (today: string, tenders: readonly Tender[]): string => {
  const fingerprint = createHash('sha256');
  for (const { key, contentHash } of tenders) {
    fingerprint.update(`${tenderKeyId(key)} ${contentHash}\n`);
  }
  return `demo ${today} ${fingerprint.digest('hex').slice(0, 12)}`;
};

export const createDemoPipeline = (deps: DemoPipelineDeps): TenderPipeline => {
  let preparedFor: string | undefined;
  return async () => {
    const today = moscowParts(deps.now()).date;
    if (today === preparedFor) {
      return [];
    }
    const dataset = buildDemoDataset(deps.now(), deps.tenderCount);
    await deps.documents.save(dataset.documents);
    await saveMissingAnalyses(dataset, deps);
    const reports = await syncTenders(
      {
        source: new FixtureTenderSource(sourceNameFor(today, dataset.tenders), dataset.tenders),
        store: deps.tenders,
        policy: deps.policy,
        sleep: deps.sleep,
        signal: deps.signal,
      },
      procurementLaws,
    );
    if (reports.every((report) => report.caughtUp)) {
      preparedFor = today;
    }
    return reports;
  };
};
