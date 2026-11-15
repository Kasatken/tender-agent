import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type SourceFile = { readonly path: string; readonly content: string };

const sourceExtensions = ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'];

const isSource = (path: string): boolean =>
  sourceExtensions.some((extension) => path.endsWith(extension)) &&
  !path.split('/').includes('node_modules');

export const listSourceFiles = (
  projectRoot: string,
  directories: readonly string[],
): readonly SourceFile[] =>
  directories.flatMap((directory) =>
    readdirSync(join(projectRoot, directory), { recursive: true, encoding: 'utf8' })
      .map((relative) => join(directory, relative).split('\\').join('/'))
      .filter(isSource)
      .sort()
      .map((path) => ({ path, content: readFileSync(join(projectRoot, path), 'utf8') })),
  );
