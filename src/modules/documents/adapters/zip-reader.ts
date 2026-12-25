import { crc32, inflateRawSync } from 'node:zlib';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';
import type { ArchiveEntry } from '../domain/archive-limits.ts';

export type ZipEntry = ArchiveEntry & {
  readonly method: number;
  readonly isEncrypted: boolean;
  readonly checksum: number;
  readonly headerOffset: number;
};

export type ZipError = 'zip.damaged' | 'zip.encrypted' | 'zip.too_large';

const endSignature = 0x06054b50;
const entrySignature = 0x02014b50;
const localSignature = 0x04034b50;
const endBytes = 22;
const entryBytes = 46;
const localBytes = 30;
const maxCommentBytes = 0xffff;
const stored = 0;
const deflated = 8;

const findEnd = (file: Buffer): number | undefined => {
  const earliest = Math.max(file.length - endBytes - maxCommentBytes, 0);
  for (let offset = file.length - endBytes; offset >= earliest; offset -= 1) {
    if (file.readUInt32LE(offset) === endSignature) {
      return offset;
    }
  }
  return undefined;
};

const readEntries = (file: Buffer): readonly ZipEntry[] | undefined => {
  const end = findEnd(file);
  if (end === undefined) {
    return undefined;
  }
  const total = file.readUInt16LE(end + 10);
  const entries: ZipEntry[] = [];
  let offset = file.readUInt32LE(end + 16);
  for (let index = 0; index < total; index += 1) {
    if (file.readUInt32LE(offset) !== entrySignature) {
      return undefined;
    }
    const nameBytes = file.readUInt16LE(offset + 28);
    const name = file.toString('utf8', offset + entryBytes, offset + entryBytes + nameBytes);
    entries.push({
      name,
      isDirectory: name.endsWith('/'),
      isEncrypted: (file.readUInt16LE(offset + 8) & 1) === 1,
      method: file.readUInt16LE(offset + 10),
      checksum: file.readUInt32LE(offset + 16),
      compressedBytes: file.readUInt32LE(offset + 20),
      uncompressedBytes: file.readUInt32LE(offset + 24),
      headerOffset: file.readUInt32LE(offset + 42),
    });
    offset +=
      entryBytes + nameBytes + file.readUInt16LE(offset + 30) + file.readUInt16LE(offset + 32);
  }
  return entries;
};

export const listZipEntries = (file: Buffer): readonly ZipEntry[] | undefined => {
  try {
    return readEntries(file);
  } catch {
    return undefined;
  }
};

const isTooLarge = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE';

const readContent = (file: Buffer, entry: ZipEntry, maxBytes: number): Buffer | undefined => {
  if (file.readUInt32LE(entry.headerOffset) !== localSignature) {
    return undefined;
  }
  const start =
    entry.headerOffset +
    localBytes +
    file.readUInt16LE(entry.headerOffset + 26) +
    file.readUInt16LE(entry.headerOffset + 28);
  const content = file.subarray(start, start + entry.compressedBytes);
  if (content.length !== entry.compressedBytes) {
    return undefined;
  }
  if (entry.method === stored) {
    return content;
  }
  return entry.method === deflated
    ? inflateRawSync(content, { maxOutputLength: maxBytes })
    : undefined;
};

export const readZipEntry = (
  file: Buffer,
  entry: ZipEntry,
  maxBytes: number,
): Result<Buffer, ZipError> => {
  if (entry.isEncrypted) {
    return err('zip.encrypted');
  }
  try {
    const content = readContent(file, entry, maxBytes);
    if (content === undefined || crc32(content) !== entry.checksum) {
      return err('zip.damaged');
    }
    return content.length > maxBytes ? err('zip.too_large') : ok(content);
  } catch (error) {
    return err(isTooLarge(error) ? 'zip.too_large' : 'zip.damaged');
  }
};
