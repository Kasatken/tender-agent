import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isReadablePage, summarizePages } from './extracted-text.ts';
import { joinBrokenWords, splitByLength, tidyPageText } from './page-text.ts';

describe('page text', () => {
  it('joins only words broken at the end of a line', () => {
    assert.equal(joinBrokenWords('требова-\nниям'), 'требованиям');
    assert.equal(joinBrokenWords('требова\u00AD\nниям'), 'требованиям');
    assert.equal(joinBrokenWords('пунктов 3-\n5'), 'пунктов 3-\n5');
    assert.equal(joinBrokenWords('44-\nФЗ'), '44-\nФЗ');
    assert.equal(joinBrokenWords('срок -\nдесять дней'), 'срок -\nдесять дней');
  });

  it('normalizes line ends, blank lines and invisible control characters', () => {
    const messy = ' Срок:  \r\n\r\n\r\n\r\n10\u0000 дней\r\nи\u0306 ';
    assert.equal(tidyPageText(messy), 'Срок:\n\n10 дней\nй');
    assert.equal(tidyPageText('1\tНоутбук'), '1\tНоутбук');
  });

  it('cleans a page of millions of spaces without choking on it', () => {
    const spaces = ' '.repeat(2_000_000);
    const started = performance.now();
    assert.equal(tidyPageText(`Текст${spaces}конец${spaces}`).length, 2_000_010);
    assert.ok(performance.now() - started < 2_000);
  });

  it('splits a long text between lines and never loses one', () => {
    const lines = Array.from({ length: 30 }, (_, index) => `строка ${index}`);
    const pages = splitByLength(lines.join('\n'), 100);
    assert.ok(pages.every((page) => page.length <= 100));
    assert.equal(pages.join('\n'), lines.join('\n'));
    assert.deepEqual(splitByLength('х'.repeat(500), 100), ['х'.repeat(500)]);
  });
});

describe('readable pages', () => {
  it('does not take a scan or a page of unknown glyphs for text', () => {
    assert.equal(isReadablePage('Участник должен иметь лицензию № 5 (ФСТЭК) — 100 %.'), true);
    assert.equal(isReadablePage('Technical specification: 16 GB, 512 GB SSD'), true);
    assert.equal(isReadablePage('стр. 7'), false);
    assert.equal(isReadablePage('\uE001\uE002\uE003 \uE004\uE005\uE006 абвгдежзик'), false);
    assert.equal(isReadablePage('Ó÷àñòíèê äîëæåí èìåòü ëèöåíçèþ'), false);
  });

  it('keeps page numbers when some pages cannot be read', () => {
    const page = 'Требования к участнику закупки';
    assert.deepEqual(summarizePages([page, 'стр. 2', page], 'exact'), {
      pages: [page, '', page],
      pagination: 'exact',
      unreadPages: [2],
    });
    assert.equal(summarizePages(['', 'стр. 2'], 'exact'), undefined);
  });
});
