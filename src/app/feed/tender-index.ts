import { foldForSearch } from '../../kernel/search-text.ts';
import type { Tender, TenderCatalog } from '../../modules/ingestion/index.ts';
import { procurementId } from '../../modules/ingestion/index.ts';
import { createPacer } from '../background/pacer.ts';

export type IndexedTender = {
  readonly id: string;
  readonly tender: Tender;
  readonly searchText: string;
  readonly firstRevision: number;
};

const eventsPerRead = 500;

const toIndexed = (id: string, tender: Tender, firstRevision: number): IndexedTender => ({
  id,
  tender,
  searchText: foldForSearch(`${tender.title} ${tender.customer.name} ${tender.key.registryNumber}`),
  firstRevision,
});

export class TenderIndex {
  private readonly catalog: TenderCatalog;
  private readonly byId = new Map<string, IndexedTender>();
  private readonly firstRevisions = new Map<string, number>();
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
      for (const { procurementId: id, revision } of changes.inserted) {
        this.firstRevisions.set(id, this.firstRevisions.get(id) ?? revision);
      }
      for (const tender of changes.tenders) {
        const id = procurementId(tender.key);
        this.byId.set(id, toIndexed(id, tender, this.firstRevisions.get(id) ?? 0));
      }
      this.lastRevision = changes.revision;
      if (pacer.isDue()) {
        await pacer.pause();
      }
    }
  }
}
