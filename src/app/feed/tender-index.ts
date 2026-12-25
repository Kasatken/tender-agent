import { foldForSearch } from '../../kernel/search-text.ts';
import type { Tender, TenderCatalog } from '../../modules/ingestion/index.ts';
import { procurementId } from '../../modules/ingestion/index.ts';
import { createPacer } from '../background/pacer.ts';

export type IndexedTender = {
  readonly id: string;
  readonly tender: Tender;
  readonly searchText: string;
};

const eventsPerRead = 500;

const toIndexed = (tender: Tender): IndexedTender => ({
  id: procurementId(tender.key),
  tender,
  searchText: foldForSearch(`${tender.title} ${tender.customer.name} ${tender.key.registryNumber}`),
});

export class TenderIndex {
  private readonly catalog: TenderCatalog;
  private readonly byId = new Map<string, IndexedTender>();
  private lastRevision = 0;
  private reading: Promise<void> | undefined;

  constructor(catalog: TenderCatalog) {
    this.catalog = catalog;
  }

  get revision(): number {
    return this.lastRevision;
  }

  get size(): number {
    return this.byId.size;
  }

  all(): readonly IndexedTender[] {
    return [...this.byId.values()];
  }

  async isBehind(): Promise<boolean> {
    const next = await this.catalog.changesSince(this.lastRevision, 1);
    return next.revision > this.lastRevision;
  }

  catchUp(): Promise<void> {
    this.reading ??= this.readChanges().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private async readChanges(): Promise<void> {
    const pacer = createPacer();
    for (;;) {
      const changes = await this.catalog.changesSince(this.lastRevision, eventsPerRead);
      if (changes.revision === this.lastRevision) {
        return;
      }
      for (const tender of changes.tenders) {
        const indexed = toIndexed(tender);
        this.byId.set(indexed.id, indexed);
      }
      this.lastRevision = changes.revision;
      if (pacer.isDue()) {
        await pacer.pause();
      }
    }
  }
}
