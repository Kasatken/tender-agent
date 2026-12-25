import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { buildDocx, wordParagraph } from './testing/zip-builder.ts';
import { WorkerTextExtractor } from './worker-text-extractor.ts';

const docx = (text: string) => buildDocx(wordParagraph(text));

describe('worker text extractor', () => {
  it('reads files in a separate thread without blocking the server', async () => {
    const extractor = new WorkerTextExtractor();
    let served = 0;
    const timer = setInterval(() => {
      served += 1;
    }, 1);
    const notice = await readFile(new URL('./fixtures/notice.pdf', import.meta.url));
    const [pdf, word] = await Promise.all([
      extractor.extract(notice),
      extractor.extract(docx('Проект контракта')),
    ]);
    clearInterval(timer);
    assert.equal(pdf.ok && pdf.value.pages.length, 3);
    assert.deepEqual(word.ok && word.value.pages, ['Проект контракта']);
    assert.ok(served > 0);
    assert.ok(notice.length > 0);
  });

  it('reads what is left of a damaged file and names the lost pages', async () => {
    const damaged = await readFile(new URL('./fixtures/notice.pdf', import.meta.url));
    const secondPage = damaged.indexOf('/Contents 9 0 R');
    assert.ok(secondPage > 0);
    damaged.fill('A', secondPage, secondPage + 200);
    const result = await new WorkerTextExtractor().extract(damaged);
    assert.ok(result.ok, JSON.stringify(result));
    assert.match(result.value.pages[0] ?? '', /Действующая лицензия ФСТЭК России/);
    assert.deepEqual(result.value.unreadPages, [2, 3]);
  });

  it('gives up on a file that takes too long and keeps working', async () => {
    const extractor = new WorkerTextExtractor({ timeoutMs: 1, maxParallel: 1 });
    const slow = await extractor.extract(docx('Первый'));
    assert.deepEqual(slow, { ok: false, error: { kind: 'extraction.timed_out' } });
    const patient = new WorkerTextExtractor({ maxParallel: 1 });
    const results = await Promise.all(
      ['Первый', 'Второй', 'Третий'].map((name) => patient.extract(docx(`Документ ${name}`))),
    );
    assert.deepEqual(
      results.map((result) => (result.ok ? result.value.pages[0] : result.error.kind)),
      ['Документ Первый', 'Документ Второй', 'Документ Третий'],
    );
  });

  it('survives a thread that runs out of memory', async () => {
    const extractor = new WorkerTextExtractor({ maxHeapMb: 8 });
    const heavy = Array.from({ length: 200_000 }, (_, index) => wordParagraph(`Пункт ${index}`));
    const result = await extractor.extract(buildDocx(heavy.join('')));
    assert.equal(result.ok, false);
    assert.equal((await new WorkerTextExtractor().extract(docx('Живой текст'))).ok, true);
  });

  it('rejects an oversized file before starting a thread', async () => {
    const limits = { maxFileBytes: 10, maxPages: 1, maxChars: 1 };
    const result = await new WorkerTextExtractor({ limits }).extract(Buffer.alloc(11));
    assert.deepEqual(result, { ok: false, error: { kind: 'extraction.too_large' } });
  });
});
