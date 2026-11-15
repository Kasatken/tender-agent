import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findComments } from './comment-scanner.ts';

const kinds = (source: string): string[] => findComments(source).map((hit) => hit.kind);

describe('comment scanner', () => {
  it('finds line and block comments with positions', () => {
    const hits = findComments('const a = 1;\nconst b = 2; // note\n/* block */ const c = 3;');
    assert.deepEqual(hits, [
      { line: 2, column: 14, kind: 'line' },
      { line: 3, column: 1, kind: 'block' },
    ]);
  });

  it('finds jsdoc and commented-out code', () => {
    assert.deepEqual(kinds('/** doc */\nexport const x = 1;'), ['block']);
    assert.deepEqual(kinds('//const old = 1;'), ['line']);
  });

  it('ignores slashes inside strings', () => {
    assert.deepEqual(kinds('const url = "https://example.org/a//b"; const s = \'/* no */\';'), []);
  });

  it('ignores slashes inside template literals, but sees comments inside interpolations', () => {
    assert.deepEqual(kinds('const t = `http://x/${1}//y`;'), []);
    assert.deepEqual(kinds('const t = `a${ value /* hidden */ }b`;'), ['block']);
    assert.deepEqual(kinds('const t = `a${ { k: `in//ner` }.k }b`;'), []);
  });

  it('distinguishes regex literals from division', () => {
    assert.deepEqual(kinds('const r = /\\/\\/ not a comment/g;'), []);
    assert.deepEqual(kinds('const r = /[/]/u.test(s);'), []);
    assert.deepEqual(kinds('const half = total / 2 / 3;'), []);
    assert.deepEqual(kinds('return /a\\/b/.test(x);'), []);
    assert.deepEqual(kinds('const q = (a) / (b); // tail'), ['line']);
  });

  it('skips a leading shebang', () => {
    assert.deepEqual(kinds('#!/usr/bin/env node\nconst a = 1;'), []);
  });
});
