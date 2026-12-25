import type { Tender } from '../../modules/ingestion/index.ts';
import { procurementId } from '../../modules/ingestion/index.ts';
import { foundTerms, termCoverage } from '../../modules/matching/index.ts';

type Checked = {
  readonly contentHash: string;
  readonly terms: ReadonlySet<string>;
  readonly found: ReadonlySet<string>;
};

export class KeywordCoverage {
  private readonly fullText: (tender: Tender) => Promise<string>;
  private readonly checked = new Map<string, Checked>();

  constructor(fullText: (tender: Tender) => Promise<string>) {
    this.fullText = fullText;
  }

  async of(tender: Tender, terms: readonly string[]): Promise<number> {
    const id = procurementId(tender.key);
    const { contentHash } = tender;
    const known = this.checked.get(id);
    const current = known?.contentHash === contentHash ? known : undefined;
    const unchecked = terms.filter((term) => current?.terms.has(term) !== true);
    if (unchecked.length === 0) {
      return termCoverage(terms, current?.found ?? new Set());
    }
    const found = foundTerms(unchecked, await this.fullText(tender));
    const next: Checked = {
      contentHash,
      terms: new Set([...(current?.terms ?? []), ...unchecked]),
      found: new Set([...(current?.found ?? []), ...found]),
    };
    this.checked.set(id, next);
    return termCoverage(terms, next.found);
  }
}
