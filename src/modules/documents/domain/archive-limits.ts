import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export type ArchiveEntry = {
  readonly name: string;
  readonly compressedBytes: number;
  readonly uncompressedBytes: number;
  readonly isDirectory: boolean;
};

export type ArchiveLimits = {
  readonly maxEntries: number;
  readonly maxEntryBytes: number;
  readonly maxTotalBytes: number;
  readonly maxCompressionRatio: number;
};

export type ArchiveRejection =
  | { readonly kind: 'archive.too_many_entries'; readonly entries: number }
  | { readonly kind: 'archive.unsafe_path'; readonly name: string }
  | { readonly kind: 'archive.entry_too_large'; readonly name: string; readonly bytes: number }
  | { readonly kind: 'archive.suspicious_ratio'; readonly name: string; readonly ratio: number }
  | { readonly kind: 'archive.total_too_large'; readonly bytes: number };

const driveLetter = /^[a-zA-Z]:/;

export const isSafeEntryPath = (name: string): boolean => {
  const normalized = name.replaceAll('\\', '/');
  return (
    normalized.length > 0 &&
    !normalized.includes('\0') &&
    !normalized.startsWith('/') &&
    !driveLetter.test(normalized) &&
    !normalized.split('/').includes('..')
  );
};

const compressionRatio = (entry: ArchiveEntry): number =>
  entry.uncompressedBytes / Math.max(entry.compressedBytes, 1);

const entryRejection = (
  entry: ArchiveEntry,
  limits: ArchiveLimits,
): ArchiveRejection | undefined => {
  if (!isSafeEntryPath(entry.name)) {
    return { kind: 'archive.unsafe_path', name: entry.name };
  }
  if (entry.uncompressedBytes > limits.maxEntryBytes) {
    return { kind: 'archive.entry_too_large', name: entry.name, bytes: entry.uncompressedBytes };
  }
  const ratio = compressionRatio(entry);
  return ratio > limits.maxCompressionRatio
    ? { kind: 'archive.suspicious_ratio', name: entry.name, ratio }
    : undefined;
};

export const checkArchive = (
  entries: readonly ArchiveEntry[],
  limits: ArchiveLimits,
): Result<readonly ArchiveEntry[], readonly ArchiveRejection[]> => {
  if (entries.length > limits.maxEntries) {
    return err([{ kind: 'archive.too_many_entries', entries: entries.length }]);
  }
  const files = entries.filter((entry) => !entry.isDirectory);
  const rejections = files
    .map((entry) => entryRejection(entry, limits))
    .filter((rejection): rejection is ArchiveRejection => rejection !== undefined);
  const total = files.reduce((sum, entry) => sum + entry.uncompressedBytes, 0);
  const totalRejection: readonly ArchiveRejection[] =
    total > limits.maxTotalBytes ? [{ kind: 'archive.total_too_large', bytes: total }] : [];
  const all = [...rejections, ...totalRejection];
  return all.length > 0 ? err(all) : ok(files);
};

export type ExtractionBudget = { readonly entryBytes: number; readonly totalBytes: number };

export const startEntry = (budget: ExtractionBudget): ExtractionBudget => ({
  ...budget,
  entryBytes: 0,
});

export const consumeBytes = (
  budget: ExtractionBudget,
  chunkBytes: number,
  entryName: string,
  limits: ArchiveLimits,
): Result<ExtractionBudget, ArchiveRejection> => {
  const next = {
    entryBytes: budget.entryBytes + chunkBytes,
    totalBytes: budget.totalBytes + chunkBytes,
  };
  if (next.entryBytes > limits.maxEntryBytes) {
    return err({ kind: 'archive.entry_too_large', name: entryName, bytes: next.entryBytes });
  }
  if (next.totalBytes > limits.maxTotalBytes) {
    return err({ kind: 'archive.total_too_large', bytes: next.totalBytes });
  }
  return ok(next);
};
