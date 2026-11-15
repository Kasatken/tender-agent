import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Okpd2Code } from './classifiers.ts';
import { okpd2Covers, parseOkpd2, parseRegion } from './classifiers.ts';
import { formatRubles, kopecks, parseRubles } from './money.ts';
import { collectResults, err, ok } from './result.ts';
import { containsFolded, foldForSearch } from './search-text.ts';

const code = (value: string): Okpd2Code => {
  const parsed = parseOkpd2(value);
  assert.ok(parsed.ok);
  return parsed.value;
};

describe('money', () => {
  it('parses decimal rubles into kopecks', () => {
    assert.deepEqual(parseRubles('1234567.89'), ok(123456789));
    assert.deepEqual(parseRubles('15,5'), ok(1550));
    assert.deepEqual(parseRubles('100'), ok(10000));
  });

  it('rejects malformed and negative amounts', () => {
    assert.equal(parseRubles('12.345').ok, false);
    assert.equal(parseRubles('-1').ok, false);
    assert.equal(kopecks(-5).ok, false);
    assert.equal(kopecks(1.5).ok, false);
    assert.equal(kopecks(Number.MAX_SAFE_INTEGER + 1).ok, false);
  });

  it('formats kopecks as rubles with grouped thousands', () => {
    const amount = parseRubles('1234567.8');
    assert.ok(amount.ok);
    assert.equal(formatRubles(amount.value), '1 234 567,80 ₽');
  });
});

describe('classifiers', () => {
  it('accepts every okpd2 hierarchy level', () => {
    for (const value of [
      '26',
      '26.2',
      '26.20',
      '26.20.1',
      '26.20.11',
      '26.20.11.1',
      '26.20.11.110',
    ]) {
      assert.equal(parseOkpd2(value).ok, true, value);
    }
  });

  it('rejects malformed okpd2 and regions', () => {
    assert.equal(parseOkpd2('2620').ok, false);
    assert.equal(parseOkpd2('26.20.11.1100').ok, false);
    assert.equal(parseRegion('7').ok, false);
    assert.equal(parseRegion('77').ok, true);
  });

  it('matches okpd2 descendants by hierarchy, not by text prefix of a segment', () => {
    assert.equal(okpd2Covers(code('26.2'), code('26.20.11.110')), true);
    assert.equal(okpd2Covers(code('26.20'), code('26.20.11')), true);
    assert.equal(okpd2Covers(code('26.20'), code('26.30.11')), false);
    assert.equal(okpd2Covers(code('26.20.11'), code('26.20')), false);
  });
});

describe('result', () => {
  it('collects all errors instead of stopping at the first', () => {
    assert.deepEqual(collectResults([ok(1), err('a'), ok(2), err('b')]), err(['a', 'b']));
    assert.deepEqual(collectResults([ok(1), ok(2)]), ok([1, 2]));
  });
});

describe('search text', () => {
  it('folds case, yo and whitespace', () => {
    assert.equal(foldForSearch('  Поставка   ЁЛОК и ёмкостей '), 'поставка елок и емкостей');
    assert.equal(containsFolded('Лицензия МЧС России', 'лицензия  мчс'), true);
    assert.equal(containsFolded('что угодно', '   '), false);
  });
});
