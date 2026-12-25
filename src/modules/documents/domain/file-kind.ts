export type FileKind = 'pdf' | 'zip' | 'docx' | 'xlsx' | 'rar' | 'seven_zip' | 'ole' | 'unknown';

export type ProcessingPlan = 'extract_text' | 'unpack' | 'unsupported';

type Signature = { readonly kind: FileKind; readonly bytes: readonly number[] };

const signatures: readonly Signature[] = [
  { kind: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { kind: 'zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { kind: 'rar', bytes: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] },
  { kind: 'seven_zip', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
  { kind: 'ole', bytes: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] },
];

const startsWith = (header: Uint8Array, bytes: readonly number[]): boolean =>
  header.length >= bytes.length && bytes.every((byte, index) => header[index] === byte);

export const detectByMagic = (header: Uint8Array): FileKind =>
  signatures.find((signature) => startsWith(header, signature.bytes))?.kind ?? 'unknown';

export const wordMainPart = /^word\/document\d*\.xml$/;

export const classifyZipContainer = (entryNames: readonly string[]): FileKind => {
  const names = new Set(entryNames);
  if (!names.has('[Content_Types].xml')) {
    return 'zip';
  }
  if (entryNames.some((name) => wordMainPart.test(name))) {
    return 'docx';
  }
  return names.has('xl/workbook.xml') ? 'xlsx' : 'zip';
};

export const processingPlan = (kind: FileKind): ProcessingPlan => {
  if (kind === 'pdf' || kind === 'docx') {
    return 'extract_text';
  }
  return kind === 'zip' ? 'unpack' : 'unsupported';
};
