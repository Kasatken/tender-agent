import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ArchiveEntry, ArchiveLimits } from './archive-limits.ts';
import { checkArchive, consumeBytes, isSafeEntryPath, startEntry } from './archive-limits.ts';
import { chunkDocument } from './chunking.ts';
import type { DownloadPolicy } from './download-policy.ts';
import {
  checkDownloadUrl,
  checkReceivedBytes,
  checkRedirect,
  isPublicAddress,
} from './download-policy.ts';
import { classifyZipContainer, detectByMagic, processingPlan } from './file-kind.ts';

const paragraph = (index: number): string =>
  `Пункт ${index}. Участник закупки должен соответствовать требованиям, установленным документацией.`;

const longPage = Array.from({ length: 12 }, (_, index) => paragraph(index + 1)).join('\n\n');

describe('chunking', () => {
  it('keeps every chunk an exact slice of its page with correct offsets', () => {
    const result = chunkDocument(
      {
        documentId: 'doc-1',
        pages: [
          { number: 1, text: longPage },
          { number: 2, text: 'Короткая страница.' },
        ],
      },
      { maxChars: 300, overlapChars: 60 },
    );
    assert.ok(result.ok);
    const pageOf = (page: number): string => (page === 1 ? longPage : 'Короткая страница.');
    for (const chunk of result.value) {
      assert.equal(chunk.text, pageOf(chunk.page).slice(chunk.start, chunk.end));
      assert.ok(chunk.text.length <= 300);
      assert.equal(chunk.text, chunk.text.trim());
    }
    assert.deepEqual(
      result.value.map((chunk) => chunk.ordinal),
      result.value.map((_, index) => index),
    );
    assert.equal(result.value.at(-1)?.page, 2);
  });

  it('covers the whole page and overlaps neighbours', () => {
    const result = chunkDocument(
      { documentId: 'd', pages: [{ number: 1, text: longPage }] },
      {
        maxChars: 250,
        overlapChars: 40,
      },
    );
    assert.ok(result.ok);
    const chunks = result.value;
    assert.equal(chunks[0]?.start, 0);
    assert.equal(chunks.at(-1)?.end, longPage.length);
    for (let index = 1; index < chunks.length; index += 1) {
      assert.ok((chunks[index]?.start ?? 0) <= (chunks[index - 1]?.end ?? 0));
      assert.ok((chunks[index]?.start ?? 0) > (chunks[index - 1]?.start ?? 0));
    }
  });

  it('prefers paragraph boundaries and never splits words when spaces exist', () => {
    const result = chunkDocument(
      { documentId: 'd', pages: [{ number: 1, text: longPage }] },
      {
        maxChars: 250,
        overlapChars: 0,
      },
    );
    assert.ok(result.ok);
    for (const chunk of result.value) {
      assert.match(chunk.text, /^Пункт \d+\./);
      assert.match(chunk.text, /\.$/);
    }
  });

  it('terminates on text without any break characters', () => {
    const solid = 'я'.repeat(1000);
    const result = chunkDocument(
      { documentId: 'd', pages: [{ number: 1, text: solid }] },
      {
        maxChars: 100,
        overlapChars: 10,
      },
    );
    assert.ok(result.ok);
    assert.equal(result.value.at(-1)?.end, 1000);
  });

  it('drops blank pages and rejects invalid options', () => {
    const blank = chunkDocument(
      { documentId: 'd', pages: [{ number: 1, text: '   \n\n  ' }] },
      {
        maxChars: 100,
        overlapChars: 10,
      },
    );
    assert.deepEqual(blank, { ok: true, value: [] });
    assert.equal(
      chunkDocument({ documentId: 'd', pages: [] }, { maxChars: 100, overlapChars: 50 }).ok,
      false,
    );
  });
});

const policy: DownloadPolicy = {
  allowedHosts: ['zakupki.gov.ru'],
  allowedProtocols: ['https:'],
  maxBytes: 1000,
  maxRedirects: 2,
  timeoutMs: 1000,
};

const rejection = (url: string): string | undefined => {
  const result = checkDownloadUrl(url, policy);
  return result.ok ? undefined : result.error.kind;
};

describe('download policy', () => {
  it('accepts allow-listed hosts and their subdomains over https', () => {
    assert.equal(rejection('https://zakupki.gov.ru/file?id=1'), undefined);
    assert.equal(rejection('https://int44.ZAKUPKI.gov.ru/file'), undefined);
  });

  it('rejects everything else that can lead to SSRF', () => {
    assert.equal(rejection('not a url'), 'download.malformed_url');
    assert.equal(rejection('http://zakupki.gov.ru/'), 'download.forbidden_protocol');
    assert.equal(rejection('file:///etc/passwd'), 'download.forbidden_protocol');
    assert.equal(rejection('https://user:pass@zakupki.gov.ru/'), 'download.credentials_in_url');
    assert.equal(rejection('https://127.0.0.1/'), 'download.ip_literal');
    assert.equal(rejection('https://2130706433/'), 'download.ip_literal');
    assert.equal(rejection('https://[::1]/'), 'download.ip_literal');
    assert.equal(rejection('https://zakupki.gov.ru:8443/'), 'download.forbidden_port');
    assert.equal(rejection('https://zakupki.gov.ru.evil.test/'), 'download.host_not_allowed');
    assert.equal(rejection('https://evilzakupki.gov.ru/'), 'download.host_not_allowed');
  });

  it('limits redirects and re-checks every redirect target', () => {
    const base = new URL('https://zakupki.gov.ru/a');
    assert.equal(checkRedirect(1, '/b', base, policy).ok, true);
    assert.equal(checkRedirect(3, '/b', base, policy).ok, false);
    assert.equal(checkRedirect(1, 'https://169.254.169.254/latest', base, policy).ok, false);
  });

  it('limits size', () => {
    assert.equal(checkReceivedBytes(1000, policy).ok, true);
    assert.equal(checkReceivedBytes(1001, policy).ok, false);
  });

  it('treats private, loopback, link-local and mapped addresses as non-public', () => {
    for (const address of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '172.20.0.1',
      '192.168.1.1',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
    ]) {
      assert.equal(isPublicAddress(address), false, address);
    }
    for (const address of ['95.167.0.1', '2a00:1450::1', '::ffff:95.167.0.1']) {
      assert.equal(isPublicAddress(address), true, address);
    }
  });

  it('closes IPv6 encodings that smuggle private IPv4 addresses', () => {
    const smuggled = [
      '::ffff:7f00:1',
      '::127.0.0.1',
      '::a9fe:a9fe',
      '64:ff9b::a00:1',
      '64:ff9b::10.0.0.1',
      '64:ff9b:1::1',
      '2002:c0a8:101::1',
      '2001:0:4136:e378::1',
      '2001:db8::1',
      'fe80::1%en0',
      '0:0:0:0:0:0:0:1',
    ];
    for (const address of smuggled) {
      assert.equal(isPublicAddress(address), false, address);
    }
    for (const address of ['64:ff9b::5fa7:1', '2002:5fa7:1::1', '2a02:6b8::feed:0ff']) {
      assert.equal(isPublicAddress(address), true, address);
    }
  });

  it('fails closed on malformed addresses', () => {
    for (const address of [
      '',
      'localhost',
      '1::2::3',
      '12345::1',
      '1:2:3:4:5:6:7:8:9',
      '::ffff:999.0.0.1',
    ]) {
      assert.equal(isPublicAddress(address), false, address);
    }
  });
});

const limits: ArchiveLimits = {
  maxEntries: 10,
  maxEntryBytes: 1000,
  maxTotalBytes: 1500,
  maxCompressionRatio: 50,
};

const entry = (
  name: string,
  uncompressedBytes: number,
  compressedBytes = uncompressedBytes,
): ArchiveEntry => ({
  name,
  compressedBytes,
  uncompressedBytes,
  isDirectory: false,
});

describe('archive limits', () => {
  it('rejects path traversal and absolute paths', () => {
    for (const name of [
      '../evil',
      'a/../../evil',
      '/etc/passwd',
      'C:\\win',
      'a\\..\\b',
      'bad\0name',
      '',
    ]) {
      assert.equal(isSafeEntryPath(name), false, name);
    }
    assert.equal(isSafeEntryPath('docs/ТЗ.docx'), true);
  });

  it('rejects zip bombs by ratio, entry size, total size and entry count', () => {
    const bomb = checkArchive([entry('a.txt', 900, 1)], limits);
    assert.ok(!bomb.ok);
    assert.equal(bomb.error[0]?.kind, 'archive.suspicious_ratio');
    const total = checkArchive([entry('a', 800), entry('b', 800)], limits);
    assert.ok(!total.ok);
    assert.equal(total.error[0]?.kind, 'archive.total_too_large');
    const many = checkArchive(
      Array.from({ length: 11 }, (_, index) => entry(`f${index}`, 1)),
      limits,
    );
    assert.equal(many.ok, false);
  });

  it('returns only files when the archive is acceptable', () => {
    const result = checkArchive(
      [entry('a', 10), { ...entry('dir/', 0), isDirectory: true }],
      limits,
    );
    assert.ok(result.ok);
    assert.deepEqual(
      result.value.map((file) => file.name),
      ['a'],
    );
  });

  it('enforces limits while streaming, regardless of declared sizes', () => {
    const first = consumeBytes({ entryBytes: 0, totalBytes: 0 }, 900, 'a', limits);
    assert.ok(first.ok);
    assert.equal(consumeBytes(first.value, 200, 'a', limits).ok, false);
    const second = consumeBytes(startEntry(first.value), 500, 'b', limits);
    assert.ok(second.ok);
    assert.equal(consumeBytes(second.value, 200, 'b', limits).ok, false);
  });
});

describe('file kind', () => {
  it('detects formats by magic bytes, not by extension', () => {
    assert.equal(detectByMagic(new TextEncoder().encode('%PDF-1.7')), 'pdf');
    assert.equal(detectByMagic(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0])), 'zip');
    assert.equal(
      detectByMagic(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
      'ole',
    );
    assert.equal(detectByMagic(Uint8Array.from([0x25])), 'unknown');
  });

  it('tells docx from plain zip by its parts', () => {
    assert.equal(classifyZipContainer(['[Content_Types].xml', 'word/document.xml']), 'docx');
    assert.equal(classifyZipContainer(['[Content_Types].xml', 'word/document2.xml']), 'docx');
    assert.equal(classifyZipContainer(['[Content_Types].xml', 'xl/workbook.xml']), 'xlsx');
    assert.equal(classifyZipContainer(['ТЗ.docx', 'Проект контракта.pdf']), 'zip');
  });

  it('plans processing for the MVP formats only', () => {
    assert.equal(processingPlan('pdf'), 'extract_text');
    assert.equal(processingPlan('docx'), 'extract_text');
    assert.equal(processingPlan('zip'), 'unpack');
    assert.equal(processingPlan('rar'), 'unsupported');
    assert.equal(processingPlan('ole'), 'unsupported');
  });
});
