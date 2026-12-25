import type { AnalysisDraft } from '../../modules/analysis/index.ts';
import type { DocumentText } from '../../modules/documents/index.ts';
import type { Tender } from '../../modules/ingestion/index.ts';
import { tenderKeyId } from '../../modules/ingestion/index.ts';
import { demoSpecs } from './demo-specs.ts';
import { buildDemoNotice } from './notice.ts';
import { editionsOf } from './tender-editions.ts';

export type DemoDataset = {
  readonly tenders: readonly Tender[];
  readonly documents: readonly DocumentText[];
  readonly drafts: ReadonlyMap<string, AnalysisDraft>;
};

export const buildDemoDataset = (now: Date, tenderCount: number): DemoDataset => {
  const notices = demoSpecs(tenderCount)
    .flatMap(editionsOf)
    .map((edition) => buildDemoNotice(edition, now));
  const drafts = new Map<string, AnalysisDraft>();
  for (const notice of notices) {
    if (notice.draft !== undefined) {
      drafts.set(tenderKeyId(notice.tender.key), notice.draft);
    }
  }
  return {
    tenders: notices.map((notice) => notice.tender),
    documents: notices.map((notice) => notice.document),
    drafts,
  };
};
