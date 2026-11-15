import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkFile } from './lib/boundary-rules.ts';
import { listSourceFiles } from './lib/source-files.ts';

const projectRoot = new URL('..', import.meta.url).pathname;
const files = listSourceFiles(projectRoot, ['src', 'scripts']);
const exists = (path: string): boolean => existsSync(join(projectRoot, path));

const violations = files.flatMap((file) => checkFile(file.path, file.content, exists));

if (violations.length > 0) {
  const lines = violations.map(
    (violation) => `${violation.from} -> ${violation.specifier}: ${violation.rule}`,
  );
  process.stderr.write(`Module boundary violations:\n${lines.join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`Module boundaries hold across ${files.length} files.\n`);
}
