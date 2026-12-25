const controlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const blankLines = /\n{3,}/g;
const wordBrokenByHyphen = /(\p{Ll})[-\u00AD\u2010]\n(\p{Ll})/gu;

export const tidyPageText = (text: string): string =>
  text
    .normalize('NFC')
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(controlCharacters, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(blankLines, '\n\n')
    .trim();

export const joinBrokenWords = (text: string): string => text.replace(wordBrokenByHyphen, '$1$2');

export const splitByLength = (text: string, maxChars: number): readonly string[] => {
  const pages: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current !== '' && current.length + line.length > maxChars) {
      pages.push(current.trim());
      current = '';
    }
    current += `${line}\n`;
  }
  pages.push(current.trim());
  return pages.filter((page) => page !== '');
};
