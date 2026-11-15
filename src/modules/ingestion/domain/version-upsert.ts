import type { Tender } from './tender.ts';
import { procurementId, tenderKeyId } from './tender.ts';

export type VersionWrite = 'insert' | 'update' | 'unchanged';

export type PlannedWrite = {
  readonly tender: Tender;
  readonly write: Exclude<VersionWrite, 'unchanged'>;
  readonly promoteToCurrent: boolean;
};

export type StoredVersions = {
  readonly hashes: ReadonlyMap<string, string>;
  readonly currentVersions: ReadonlyMap<string, number>;
};

export const decideVersionWrite = (
  storedHash: string | undefined,
  incomingHash: string,
): VersionWrite => {
  if (storedHash === undefined) {
    return 'insert';
  }
  return storedHash === incomingHash ? 'unchanged' : 'update';
};

export const shouldPromoteToCurrent = (
  currentVersion: number | undefined,
  incomingVersion: number,
): boolean => currentVersion === undefined || incomingVersion >= currentVersion;

export const dedupeByKeepingLast = (tenders: readonly Tender[]): readonly Tender[] => {
  const byKey = new Map<string, Tender>();
  for (const tender of tenders) {
    const id = tenderKeyId(tender.key);
    byKey.delete(id);
    byKey.set(id, tender);
  }
  return [...byKey.values()];
};

const latestVersions = (
  tenders: readonly Tender[],
  stored: StoredVersions,
): ReadonlyMap<string, number> => {
  const latest = new Map<string, number>();
  for (const tender of tenders) {
    const id = procurementId(tender.key);
    const known = latest.get(id) ?? stored.currentVersions.get(id) ?? -1;
    latest.set(id, Math.max(known, tender.key.version));
  }
  return latest;
};

export const planVersionWrites = (
  tenders: readonly Tender[],
  stored: StoredVersions,
): readonly PlannedWrite[] => {
  const unique = dedupeByKeepingLast(tenders);
  const latest = latestVersions(unique, stored);
  return unique.flatMap((tender): PlannedWrite[] => {
    const write = decideVersionWrite(
      stored.hashes.get(tenderKeyId(tender.key)),
      tender.contentHash,
    );
    if (write === 'unchanged') {
      return [];
    }
    const promoteToCurrent = tender.key.version === latest.get(procurementId(tender.key));
    return [{ tender, write, promoteToCurrent }];
  });
};
