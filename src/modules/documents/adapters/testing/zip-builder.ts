import { crc32, deflateRawSync } from 'node:zlib';

export type ZipPart = {
  readonly name: string;
  readonly content: string | Buffer;
  readonly isStored?: boolean;
  readonly isEncrypted?: boolean;
  readonly declaredBytes?: number;
};

const versionNeeded = 20;

const header = (signature: number, bytes: number, part: ZipPart, data: Buffer, raw: Buffer) => {
  const isCentral = bytes === 46;
  const shift = isCentral ? 2 : 0;
  const buffer = Buffer.alloc(bytes);
  buffer.writeUInt32LE(signature, 0);
  buffer.writeUInt16LE(versionNeeded, 4);
  buffer.writeUInt16LE(part.isEncrypted === true ? 1 : 0, 6 + shift);
  buffer.writeUInt16LE(part.isStored === true ? 0 : 8, 8 + shift);
  buffer.writeUInt32LE(crc32(raw), 14 + shift);
  buffer.writeUInt32LE(data.length, 18 + shift);
  buffer.writeUInt32LE(part.declaredBytes ?? raw.length, 22 + shift);
  buffer.writeUInt16LE(Buffer.byteLength(part.name), 26 + shift);
  return buffer;
};

export const buildZip = (parts: readonly ZipPart[]): Buffer => {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const part of parts) {
    const raw = Buffer.from(part.content);
    const data = part.isStored === true ? raw : deflateRawSync(raw);
    const name = Buffer.from(part.name);
    const entry = header(0x02014b50, 46, part, data, raw);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    local.push(header(0x04034b50, 30, part, data, raw), name, data);
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
};

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

export const wordPart = (body: string, root = 'document'): string =>
  `<?xml version="1.0"?><w:${root} xmlns:w="${wordNamespace}">${body}</w:${root}>`;

export const wordParagraph = (text: string): string => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

export const buildDocx = (body: string, extra: readonly ZipPart[] = []): Buffer =>
  buildZip([
    { name: '[Content_Types].xml', content: '<Types/>' },
    { name: 'word/document.xml', content: wordPart(`<w:body>${body}</w:body>`) },
    ...extra,
  ]);
