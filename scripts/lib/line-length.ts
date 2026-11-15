export type LongLine = { readonly line: number; readonly length: number };

const stringOnlyLine = /^\s*(?:[\w$]+:\s*)?(?:'[^']*'|"[^"]*"|`[^`]*`)\s*[,;)]*\s*$/;

export const isStringOnlyLine = (text: string): boolean => stringOnlyLine.test(text);

export const findLongLines = (source: string, maxLength: number): readonly LongLine[] =>
  source
    .split('\n')
    .map((text, index) => ({ text, line: index + 1, length: [...text].length }))
    .filter((entry) => entry.length > maxLength && !isStringOnlyLine(entry.text))
    .map(({ line, length }) => ({ line, length }));
