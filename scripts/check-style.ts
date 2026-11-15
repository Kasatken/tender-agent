import { findLongLines } from './lib/line-length.ts';
import { listSourceFiles } from './lib/source-files.ts';

const maxLineLength = 100;
const projectRoot = new URL('..', import.meta.url).pathname;
const files = listSourceFiles(projectRoot, ['src', 'scripts', 'web']);

const findings = files.flatMap((file) =>
  findLongLines(file.content, maxLineLength).map(
    (hit) => `${file.path}:${hit.line} is ${hit.length} characters long`,
  ),
);

if (findings.length > 0) {
  process.stderr.write(`Lines longer than ${maxLineLength} characters:\n${findings.join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`All lines fit ${maxLineLength} characters in ${files.length} files.\n`);
}
