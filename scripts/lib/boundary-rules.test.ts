import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  checkFile,
  checkImport,
  extractImports,
  findModuleCycle,
  locate,
  moduleGraph,
} from './boundary-rules.ts';

const everything = (): boolean => true;
const rulesFor = (from: string, specifier: string, typeOnly = false): string | undefined =>
  checkImport(from, { specifier, typeOnly }, everything)?.rule;

describe('import extraction', () => {
  it('reads static, multiline, type-only, re-export and dynamic imports', () => {
    const source = readFileSync(new URL('./fixtures/imports.fixture.txt', import.meta.url), 'utf8');
    assert.deepEqual(extractImports(source), [
      { specifier: './a.ts', typeOnly: true },
      { specifier: '../b.ts', typeOnly: false },
      { specifier: './side.ts', typeOnly: false },
      { specifier: './d.ts', typeOnly: false },
      { specifier: './e.ts', typeOnly: true },
      { specifier: './f.ts', typeOnly: false },
    ]);
  });
});

describe('locations', () => {
  it('classifies the layout', () => {
    assert.deepEqual(locate('src/kernel/result.ts'), { layer: 'kernel' });
    assert.deepEqual(locate('src/modules/matching/index.ts'), {
      layer: 'module-index',
      module: 'matching',
    });
    assert.deepEqual(locate('src/modules/matching/domain/x.ts'), {
      layer: 'domain',
      module: 'matching',
    });
    assert.deepEqual(locate('src/app/http/server.ts'), { layer: 'app' });
    assert.deepEqual(locate('src/platform/sqlite.ts'), { layer: 'platform' });
    assert.deepEqual(locate('src/helpers/x.ts'), { layer: 'unplaced' });
  });
});

describe('boundary rules', () => {
  it('lets the domain use kernel and its own domain only', () => {
    assert.equal(rulesFor('src/modules/a/domain/x.ts', '../../../kernel/result.ts'), undefined);
    assert.equal(rulesFor('src/modules/a/domain/x.ts', './y.ts'), undefined);
    assert.match(rulesFor('src/modules/a/domain/x.ts', '../application/p.ts') ?? '', /own domain/);
    assert.match(rulesFor('src/modules/a/domain/x.ts', 'node:fs') ?? '', /external/);
  });

  it('allows cross-module access only through index.ts, type-only from the domain', () => {
    assert.match(
      rulesFor('src/modules/a/application/x.ts', '../../b/domain/y.ts') ?? '',
      /index\.ts/,
    );
    assert.equal(rulesFor('src/modules/a/application/x.ts', '../../b/index.ts'), undefined);
    assert.match(rulesFor('src/modules/a/domain/x.ts', '../../b/index.ts') ?? '', /import type/);
    assert.equal(rulesFor('src/modules/a/domain/x.ts', '../../b/index.ts', true), undefined);
  });

  it('keeps the kernel free of modules and externals', () => {
    assert.match(rulesFor('src/kernel/x.ts', '../modules/a/index.ts') ?? '', /kernel must not/);
    assert.match(rulesFor('src/kernel/x.ts', 'zod') ?? '', /external/);
  });

  it('allows externals in adapters and node test modules in tests', () => {
    assert.equal(rulesFor('src/modules/a/adapters/pg.ts', 'pg-boss'), undefined);
    assert.equal(rulesFor('src/modules/a/domain/x.test.ts', 'node:test'), undefined);
    assert.match(rulesFor('src/modules/a/domain/x.test.ts', 'node:fs') ?? '', /external/);
  });

  it('requires explicit extensions and existing targets', () => {
    assert.match(rulesFor('src/modules/a/domain/x.ts', './y') ?? '', /\.ts/);
    const missing = checkImport(
      'src/modules/a/domain/x.ts',
      { specifier: './y.ts', typeOnly: false },
      () => false,
    );
    assert.match(missing?.rule ?? '', /does not exist/);
  });

  it('lets the app compose modules through index.ts and adapters only', () => {
    assert.equal(rulesFor('src/app/main.ts', '../modules/a/index.ts'), undefined);
    assert.equal(rulesFor('src/app/main.ts', '../modules/a/adapters/memory.ts'), undefined);
    assert.equal(rulesFor('src/app/main.ts', 'node:http'), undefined);
    assert.equal(rulesFor('src/app/http/server.ts', '../config.ts'), undefined);
    assert.match(
      rulesFor('src/app/main.ts', '../modules/a/domain/x.ts') ?? '',
      /index\.ts or adapters/,
    );
    assert.match(
      rulesFor('src/modules/a/adapters/x.ts', '../../../app/main.ts') ?? '',
      /only the app/,
    );
  });

  it('keeps the platform technical: externals and kernel in, adapters and app out', () => {
    assert.equal(rulesFor('src/platform/sqlite.ts', 'node:sqlite'), undefined);
    assert.equal(rulesFor('src/platform/sqlite.ts', '../kernel/result.ts'), undefined);
    assert.match(
      rulesFor('src/platform/sqlite.ts', '../modules/a/index.ts') ?? '',
      /platform must/,
    );
    assert.equal(rulesFor('src/modules/a/adapters/x.ts', '../../../platform/sqlite.ts'), undefined);
    assert.equal(rulesFor('src/app/bootstrap.ts', '../platform/sqlite.ts'), undefined);
    for (const layer of ['domain', 'application']) {
      const rule = rulesFor(`src/modules/a/${layer}/x.ts`, '../../../platform/sqlite.ts');
      assert.match(rule ?? '', /only adapters and app/, layer);
    }
    assert.match(rulesFor('src/kernel/x.ts', '../platform/sqlite.ts') ?? '', /only adapters/);
  });

  it('flags files placed outside the layout', () => {
    assert.equal(checkFile('src/utils/misc.ts', '', everything).length, 1);
  });
});

describe('module cycles', () => {
  const file = (module: string, imported: string) => ({
    path: `src/modules/${module}/domain/x.ts`,
    content: `import type { X } from '../../${imported}/index.ts';`,
  });

  it('finds a cycle through several modules, even when every import is type-only', () => {
    const files = [file('a', 'b'), file('b', 'c'), file('c', 'a')];
    assert.deepEqual(findModuleCycle(moduleGraph(files)), ['a', 'b', 'c', 'a']);
  });

  it('accepts a shared dependency and ignores imports made by tests', () => {
    const inTest = { ...file('c', 'a'), path: 'src/modules/c/domain/x.test.ts' };
    const files = [file('a', 'c'), file('b', 'c'), file('a', 'b'), inTest];
    assert.equal(findModuleCycle(moduleGraph(files)), undefined);
  });
});
