import type { AnalysisDraft } from '../../modules/analysis/index.ts';
import type { Tender } from '../../modules/ingestion/index.ts';
import { procurementId } from '../../modules/ingestion/index.ts';
import type { ProfileInput } from '../../modules/profiles/index.ts';
import { demoProfile } from './demo-profile.ts';
import type { DemoDocument } from './notice.ts';
import { buildDemoNotice } from './notice.ts';
import { demoTenderSpecs } from './tender-specs.ts';

export type DemoDataset = {
  readonly tenders: readonly Tender[];
  readonly documents: readonly DemoDocument[];
  readonly drafts: ReadonlyMap<string, AnalysisDraft>;
  readonly profile: ProfileInput;
};

export const buildDemoDataset = (tenantId: string, now: Date): DemoDataset => {
  const notices = demoTenderSpecs.map((spec) => buildDemoNotice(spec, now));
  const drafts = new Map<string, AnalysisDraft>();
  for (const notice of notices) {
    if (notice.draft !== undefined) {
      drafts.set(procurementId(notice.tender.key), notice.draft);
    }
  }
  return {
    tenders: notices.map((notice) => notice.tender),
    documents: notices.map((notice) => notice.document),
    drafts,
    profile: demoProfile(tenantId, now),
  };
};
