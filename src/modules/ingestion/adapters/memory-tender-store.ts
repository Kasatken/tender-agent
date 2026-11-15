import type {
  BatchCommit,
  SourceCursor,
  TenderCatalog,
  TenderStore,
  TenderStoredEvent,
} from '../application/ports.ts';
import type { ProcurementLaw, Tender, TenderKey } from '../domain/tender.ts';
import { procurementId, tenderKeyId } from '../domain/tender.ts';

export class MemoryTenderStore implements TenderStore, TenderCatalog {
  private readonly versions = new Map<string, Tender>();
  private readonly current = new Map<string, string>();
  private readonly cursors = new Map<string, SourceCursor>();
  private readonly outbox: TenderStoredEvent[] = [];
  private readonly seenEvents = new Set<string>();

  async loadCursor(sourceName: string, law: ProcurementLaw): Promise<SourceCursor | undefined> {
    return this.cursors.get(`${sourceName}:${law}`);
  }

  async findVersionHashes(keys: readonly TenderKey[]): Promise<ReadonlyMap<string, string>> {
    const found = new Map<string, string>();
    for (const key of keys) {
      const id = tenderKeyId(key);
      const stored = this.versions.get(id);
      if (stored !== undefined) {
        found.set(id, stored.contentHash);
      }
    }
    return found;
  }

  async findCurrentVersions(
    procurementIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const found = new Map<string, number>();
    for (const id of procurementIds) {
      const currentId = this.current.get(id);
      const tender = currentId === undefined ? undefined : this.versions.get(currentId);
      if (tender !== undefined) {
        found.set(id, tender.key.version);
      }
    }
    return found;
  }

  async commitBatch(commit: BatchCommit): Promise<void> {
    for (const change of commit.changes) {
      const id = tenderKeyId(change.tender.key);
      this.versions.set(id, change.tender);
      if (change.promoteToCurrent) {
        this.current.set(procurementId(change.tender.key), id);
      }
    }
    for (const event of commit.events) {
      if (!this.seenEvents.has(event.idempotencyKey)) {
        this.seenEvents.add(event.idempotencyKey);
        this.outbox.push(event);
      }
    }
    this.cursors.set(`${commit.sourceName}:${commit.law}`, commit.cursor);
  }

  async listCurrent(): Promise<readonly Tender[]> {
    return [...this.current.values()]
      .map((id) => this.versions.get(id))
      .filter((tender): tender is Tender => tender !== undefined);
  }

  async findCurrent(id: string): Promise<Tender | undefined> {
    const currentId = this.current.get(id);
    return currentId === undefined ? undefined : this.versions.get(currentId);
  }

  drainOutbox(): readonly TenderStoredEvent[] {
    return this.outbox.splice(0, this.outbox.length);
  }
}
