export type CommentHit = {
  readonly line: number;
  readonly column: number;
  readonly kind: 'line' | 'block';
};

type Mode = 'code' | 'template';

type Scanner = {
  readonly source: string;
  index: number;
  mode: Mode;
  braceDepth: number;
  readonly templateDepths: number[];
  regexAllowed: boolean;
  readonly hits: CommentHit[];
};

const regexPrecedingKeywords = new Set([
  'return',
  'typeof',
  'instanceof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'yield',
  'await',
]);

const identifierPart = /[\p{L}\p{N}_$]/u;
const operatorChars = new Set([...'(,=:[!&|?{};+-*%<>~^']);

const position = (source: string, index: number): { line: number; column: number } => {
  const before = source.slice(0, index);
  const lines = before.split('\n');
  return { line: lines.length, column: (lines.at(-1) ?? '').length + 1 };
};

const record = (scanner: Scanner, kind: CommentHit['kind']): void => {
  scanner.hits.push({ ...position(scanner.source, scanner.index), kind });
};

const skipLineComment = (scanner: Scanner): void => {
  const end = scanner.source.indexOf('\n', scanner.index);
  scanner.index = end === -1 ? scanner.source.length : end;
};

const skipBlockComment = (scanner: Scanner): void => {
  const end = scanner.source.indexOf('*/', scanner.index + 2);
  scanner.index = end === -1 ? scanner.source.length : end + 2;
};

const skipQuoted = (scanner: Scanner, quote: string): void => {
  let cursor = scanner.index + 1;
  while (cursor < scanner.source.length && scanner.source[cursor] !== quote) {
    cursor += scanner.source[cursor] === '\\' ? 2 : 1;
  }
  scanner.index = cursor + 1;
  scanner.regexAllowed = false;
};

const skipRegex = (scanner: Scanner): void => {
  let cursor = scanner.index + 1;
  let inClass = false;
  while (cursor < scanner.source.length) {
    const char = scanner.source[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === '\n') {
      break;
    }
    if (char === '[') {
      inClass = true;
    } else if (char === ']') {
      inClass = false;
    } else if (char === '/' && !inClass) {
      break;
    }
    cursor += 1;
  }
  cursor += 1;
  while (cursor < scanner.source.length && identifierPart.test(scanner.source[cursor] ?? '')) {
    cursor += 1;
  }
  scanner.index = cursor;
  scanner.regexAllowed = false;
};

const skipWord = (scanner: Scanner): void => {
  let cursor = scanner.index;
  while (cursor < scanner.source.length && identifierPart.test(scanner.source[cursor] ?? '')) {
    cursor += 1;
  }
  const word = scanner.source.slice(scanner.index, cursor);
  scanner.index = cursor;
  scanner.regexAllowed = regexPrecedingKeywords.has(word);
};

const scanTemplate = (scanner: Scanner): void => {
  const char = scanner.source[scanner.index];
  if (char === '\\') {
    scanner.index += 2;
    return;
  }
  if (char === '`') {
    scanner.mode = 'code';
    scanner.index += 1;
    scanner.regexAllowed = false;
    return;
  }
  if (char === '$' && scanner.source[scanner.index + 1] === '{') {
    scanner.templateDepths.push(scanner.braceDepth);
    scanner.braceDepth = 0;
    scanner.mode = 'code';
    scanner.index += 2;
    scanner.regexAllowed = true;
    return;
  }
  scanner.index += 1;
};

const closeBrace = (scanner: Scanner): void => {
  if (scanner.braceDepth === 0 && scanner.templateDepths.length > 0) {
    scanner.braceDepth = scanner.templateDepths.pop() ?? 0;
    scanner.mode = 'template';
  } else {
    scanner.braceDepth -= 1;
    scanner.regexAllowed = true;
  }
  scanner.index += 1;
};

const scanSlash = (scanner: Scanner): void => {
  const next = scanner.source[scanner.index + 1];
  if (next === '/') {
    record(scanner, 'line');
    skipLineComment(scanner);
  } else if (next === '*') {
    record(scanner, 'block');
    skipBlockComment(scanner);
  } else if (scanner.regexAllowed) {
    skipRegex(scanner);
  } else {
    scanner.index += 1;
    scanner.regexAllowed = true;
  }
};

const scanCode = (scanner: Scanner): void => {
  const char = scanner.source[scanner.index] ?? '';
  if (char === '/') {
    scanSlash(scanner);
  } else if (char === "'" || char === '"') {
    skipQuoted(scanner, char);
  } else if (char === '`') {
    scanner.mode = 'template';
    scanner.index += 1;
  } else if (char === '{') {
    scanner.braceDepth += 1;
    scanner.regexAllowed = true;
    scanner.index += 1;
  } else if (char === '}') {
    closeBrace(scanner);
  } else if (identifierPart.test(char)) {
    skipWord(scanner);
  } else {
    if (operatorChars.has(char)) {
      scanner.regexAllowed = true;
    } else if (char === ')' || char === ']') {
      scanner.regexAllowed = false;
    }
    scanner.index += 1;
  }
};

const skipShebang = (source: string): number =>
  source.startsWith('#!') ? source.indexOf('\n') + 1 || source.length : 0;

export const findComments = (source: string): readonly CommentHit[] => {
  const scanner: Scanner = {
    source,
    index: skipShebang(source),
    mode: 'code',
    braceDepth: 0,
    templateDepths: [],
    regexAllowed: true,
    hits: [],
  };
  while (scanner.index < source.length) {
    if (scanner.mode === 'template') {
      scanTemplate(scanner);
    } else {
      scanCode(scanner);
    }
  }
  return scanner.hits;
};
