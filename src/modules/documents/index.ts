export type {
  AttachmentStore,
  DocumentSummary,
  DocumentText,
  DocumentTextStore,
  TextExtractor,
} from './application/ports.ts';
export type {
  ArchiveEntry,
  ArchiveLimits,
  ArchiveRejection,
  ExtractionBudget,
} from './domain/archive-limits.ts';
export {
  checkArchive,
  consumeBytes,
  isSafeEntryPath,
  startEntry,
} from './domain/archive-limits.ts';
export type {
  Chunk,
  ChunkingError,
  ChunkingOptions,
  ExtractedDocument,
  ExtractedPage,
} from './domain/chunking.ts';
export { chunkDocument } from './domain/chunking.ts';
export type { DownloadPolicy, DownloadRejection } from './domain/download-policy.ts';
export {
  checkDownloadUrl,
  checkReceivedBytes,
  checkRedirect,
  checkResolvedAddress,
  isPublicAddress,
} from './domain/download-policy.ts';
export type {
  ExtractedText,
  ExtractionError,
  ExtractionLimits,
  Pagination,
} from './domain/extracted-text.ts';
export type { FileKind, ProcessingPlan } from './domain/file-kind.ts';
export { classifyZipContainer, detectByMagic, processingPlan } from './domain/file-kind.ts';
