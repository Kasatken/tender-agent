import { foldForSearch } from '../../kernel/search-text.ts';
import type { InsertedVersion, Tender, TenderCatalog } from '../../modules/ingestion/index.ts';
import { procurementId } from '../../modules/ingestion/index.ts';
import { createPacer } from '../background/pacer.ts';

export type IndexedTender = {
  readonly id: string;
  readonly tender: Tender;
  readonly searchText: string;
  readonly firstRevision: number;
  readonly isRevised: boolean;
};

type Origin = { readonly firstRevision: number; readonly versions: number };

const eventsPerRead = 500;

const toIndexed = (id: string, tender: Tender, origin: Origin | undefined): IndexedTender => ({
  id,
  tender,
  searchText: foldForSearch(`${tender.title} ${tender.customer.name} ${tender.key.registryNumber}`),
  firstRevision: origin?.firstRevision ?? 0,
  isRevised: (origin?.versions ?? 1) > 1,
});

export class TenderIndex {
  private readonly catalog: TenderCatalog;
  private readonly byId = new Map<string, IndexedTender>();
  private readonly origins = new Map<string, Origin>();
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
      for (const inserted of changes.inserted) {
        this.noteInserted(inserted);
      }
      for (const tender of changes.tenders) {
        const id = procurementId(tender.key);
        this.byId.set(id, toIndexed(id, tender, this.origins.get(id)));
      }
      this.lastRevision = changes.revision;
      if (pacer.isDue()) {
        await pacer.pause();
      }
    }
  }

  private noteInserted({ procurementId: id, revision }: InsertedVersion): void {
    const known = this.origins.get(id);
    const firstRevision = known?.firstRevision ?? revision;
    this.origins.set(id, { firstRevision, versions: (known?.versions ?? 0) + 1 });
    const indexed = this.byId.get(id);
    if (indexed !== undefined) {
      this.byId.set(id, { ...indexed, isRevised: true });
    }
  }
}
