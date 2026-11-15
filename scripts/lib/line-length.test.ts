import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findLongLines, isStringOnlyLine } from './line-length.ts';

describe('line length', () => {
  it('counts characters, not bytes, so Cyrillic is measured fairly', () => {
    assert.deepEqual(findLongLines('я'.repeat(10), 10), []);
    const code = `const x = '${'я'.repeat(10)}';`;
    assert.deepEqual(findLongLines(code, 10), [{ line: 1, length: 23 }]);
  });

  it('allows long string literals that stand alone on a line, like prose in data files', () => {
    assert.equal(isStringOnlyLine(`    'Очень длинное предложение из документации',`), true);
    assert.equal(isStringOnlyLine('  `шаблон ${value}`;'), true);
    assert.equal(isStringOnlyLine(`      text: 'Требование из извещения',`), true);
    assert.equal(isStringOnlyLine(`  call('строка', other);`), false);
  });
});
