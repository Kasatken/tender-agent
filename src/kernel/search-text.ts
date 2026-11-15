const whitespaceRun = /\s+/gu;

export const foldForSearch = (text: string): string =>
  text.normalize('NFC').toLowerCase().replaceAll('ё', 'е').replace(whitespaceRun, ' ').trim();

export const foldedContains = (foldedHaystack: string, needle: string): boolean => {
  const foldedNeedle = foldForSearch(needle);
  return foldedNeedle.length > 0 && foldedHaystack.includes(foldedNeedle);
};

export const containsFolded = (haystack: string, needle: string): boolean =>
  foldedContains(foldForSearch(haystack), needle);
