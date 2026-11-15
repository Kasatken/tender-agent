import { findComments } from './lib/comment-scanner.ts';
import { listSourceFiles } from './lib/source-files.ts';

const projectRoot = new URL('..', import.meta.url).pathname;
const files = listSourceFiles(projectRoot, ['src', 'scripts', 'web']);

const findings = files.flatMap((file) =>
  findComments(file.content).map(
    (hit) => `${file.path}:${hit.line}:${hit.column} ${hit.kind} comment`,
  ),
);

if (findings.length > 0) {
  process.stderr.write(`Comments are forbidden in code:\n${findings.join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`No comments found in ${files.length} files.\n`);
}
