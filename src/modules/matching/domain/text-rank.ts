import { foldForSearch, foldedContains } from '../../../kernel/search-text.ts';

export const termCoverage = (terms: readonly string[], text: string): number => {
  if (terms.length === 0) {
    return 0;
  }
  const folded = foldForSearch(text);
  return terms.filter((term) => foldedContains(folded, term)).length / terms.length;
};
