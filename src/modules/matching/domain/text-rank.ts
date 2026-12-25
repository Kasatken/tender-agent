import { foldForSearch, foldedContains } from '../../../kernel/search-text.ts';

export const foundTerms = (terms: readonly string[], text: string): ReadonlySet<string> => {
  const folded = foldForSearch(text);
  return new Set(terms.filter((term) => foldedContains(folded, term)));
};

export const termCoverage = (terms: readonly string[], found: ReadonlySet<string>): number =>
  terms.length === 0 ? 0 : terms.filter((term) => found.has(term)).length / terms.length;
