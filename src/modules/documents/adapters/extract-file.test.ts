import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import type { ExtractionLimits } from '../domain/extracted-text.ts';
import { extractFileText } from './extract-file.ts';
import type { ZipPart } from './testing/zip-builder.ts';
import { buildDocx, buildZip, wordParagraph, wordPart } from './testing/zip-builder.ts';

const limits: ExtractionLimits = { maxFileBytes: 1_000_000, maxPages: 50, maxChars: 50_000 };

const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url));

const pagesOf = async (file: Uint8Array, overrides: Partial<ExtractionLimits> = {}) => {
  const result = await extractFileText(file, { ...limits, ...overrides });
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
};

const errorOf = async (file: Uint8Array, overrides: Partial<ExtractionLimits> = {}) => {
  const result = await extractFileText(file, { ...limits, ...overrides });
  return result.ok ? 'ok' : result.error.kind;
};

const blankPdf = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF',
);

describe('pdf text', () => {
  it('reads tables and paragraphs, joins hyphenated words and reports scanned pages', async () => {
    const text = await pagesOf(await fixture('notice.pdf'));
    assert.equal(text.pagination, 'exact');
    assert.equal(text.pages.length, 3);
    assert.match(text.pages[0] ?? '', /Срок подачи заявок: 29\.12\.2026 09:00 \(МСК\)\./);
    assert.match(text.pages[0] ?? '', /1 Действующая лицензия ФСТЭК России/);
    assert.match(text.pages[0] ?? '', /должен соответствовать требованиям закона/);
    assert.match(text.pages[1] ?? '', /^Выписка из ЕГРЮЛ/);
    assert.equal(text.pages[2], '');
    assert.deepEqual(text.unreadPages, [3]);
  });

  it('reads a file made by another program', async () => {
    const { pages } = await pagesOf(await fixture('quartz.pdf'));
    assert.deepEqual(pages, [
      'Обеспечение исполнения контракта: 5 % от цены контракта.\n' +
        'Поставка в течение 10 рабочих дней.',
    ]);
  });

  it('finds the header behind a few stray bytes', async () => {
    const shifted = Buffer.concat([Buffer.from('\r\n\r\n'), await fixture('quartz.pdf')]);
    assert.equal((await pagesOf(shifted)).pages.length, 1);
  });

  it('explains why a file cannot be read', async () => {
    assert.equal(await errorOf(await fixture('locked.pdf')), 'extraction.encrypted');
    assert.equal(await errorOf(blankPdf), 'extraction.no_text');
    assert.equal(await errorOf(Buffer.from('%PDF-1.7\nмусор')), 'extraction.damaged');
    const notice = await fixture('notice.pdf');
    assert.equal(await errorOf(notice, { maxPages: 2 }), 'extraction.too_large');
    assert.equal(await errorOf(notice, { maxChars: 100 }), 'extraction.too_large');
    assert.equal(await errorOf(notice, { maxFileBytes: 1000 }), 'extraction.too_large');
  });
});

describe('docx text', () => {
  it('reads a file saved by a real program', async () => {
    const text = await pagesOf(await fixture('contract.docx'));
    assert.deepEqual(text, {
      pages: [
        'Проект контракта\nПоставщик обязан поставить товар в течение 10 рабочих дней.\n' +
          'Штраф: 0,1 % за каждый день просрочки.',
      ],
      pagination: 'approximate',
      unreadPages: [],
    });
  });

  it('adds footnotes, where requirements like to hide', async () => {
    const separator = `<w:footnote w:type="separator">${wordParagraph('---')}</w:footnote>`;
    const note = `<w:footnote w:id="2">${wordParagraph('Кроме субподрядчиков.')}</w:footnote>`;
    const footnotes: ZipPart = {
      name: 'word/footnotes.xml',
      content: wordPart(separator + note, 'footnotes'),
    };
    const { pages } = await pagesOf(buildDocx(wordParagraph('Нужен опыт поставки.'), [footnotes]));
    assert.deepEqual(pages, ['Нужен опыт поставки.', 'Кроме субподрядчиков.']);
  });

  it('splits a long document without page marks between paragraphs', async () => {
    const body = Array.from({ length: 200 }, (_, index) => wordParagraph(`Пункт ${index}. Текст.`));
    const { pages } = await pagesOf(buildDocx(body.join('')));
    assert.ok(pages.length > 1);
    assert.ok(pages.every((page) => page.length <= 3000 && /^Пункт \d+\./.test(page)));
    assert.equal(pages.join('\n').match(/Пункт/g)?.length, 200);
  });

  it('refuses archives that try to exhaust the server', async () => {
    const bomb = wordParagraph('0'.repeat(20_000_000));
    assert.equal(await errorOf(buildDocx(bomb)), 'extraction.too_large');
    const lying = buildZip([
      { name: '[Content_Types].xml', content: '<Types/>' },
      { name: 'word/document.xml', content: wordPart('0'.repeat(80_000_000)), declaredBytes: 900 },
    ]);
    assert.equal(await errorOf(lying), 'extraction.too_large');
  });

  it('refuses broken, protected and foreign files with the right reason', async () => {
    const docx = buildDocx(wordParagraph('Текст документа'));
    assert.equal(await errorOf(docx.subarray(0, docx.length - 30)), 'extraction.damaged');
    const corrupted = Buffer.from(docx);
    corrupted.fill(0xff, 90, 140);
    assert.equal(await errorOf(corrupted), 'extraction.damaged');
    const price = 'Цена контракта 4 860 000,00 руб.';
    const main = { name: 'word/document.xml', content: wordPart(wordParagraph(price)) };
    const altered = buildZip([
      { name: '[Content_Types].xml', content: '<Types/>' },
      { ...main, isStored: true },
    ]);
    assert.equal(await errorOf(altered), 'ok');
    altered.write('9', altered.indexOf('4 860'));
    assert.equal(await errorOf(altered), 'extraction.damaged');
    const locked = buildZip([
      { name: '[Content_Types].xml', content: '<Types/>' },
      { name: 'word/document.xml', content: 'x', isEncrypted: true },
    ]);
    assert.equal(await errorOf(locked), 'extraction.encrypted');
    assert.equal(await errorOf(buildDocx('')), 'extraction.no_text');
    assert.equal(await errorOf(buildZip([{ name: 'a.txt', content: 'x' }])), unsupported);
    assert.equal(await errorOf(Buffer.from('просто текст')), unsupported);
    assert.equal(await errorOf(Buffer.alloc(0)), unsupported);
  });
});

const unsupported = 'extraction.unsupported_format';
