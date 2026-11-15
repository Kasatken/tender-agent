import type { Result } from './result.ts';
import { err, ok } from './result.ts';

export type Okpd2Code = string & { readonly brand: 'Okpd2Code' };
export type RegionCode = string & { readonly brand: 'RegionCode' };

export type ClassifierError =
  | { readonly kind: 'classifier.malformed_okpd2'; readonly input: string }
  | { readonly kind: 'classifier.malformed_region'; readonly input: string };

const okpd2Pattern = /^\d{2}(?:\.\d{1,2}(?:\.\d{1,2}(?:\.\d{1,3})?)?)?$/;
const regionPattern = /^\d{2}$/;

export const parseOkpd2 = (input: string): Result<Okpd2Code, ClassifierError> => {
  const trimmed = input.trim();
  return okpd2Pattern.test(trimmed)
    ? ok(trimmed as Okpd2Code)
    : err({ kind: 'classifier.malformed_okpd2', input });
};

export const parseRegion = (input: string): Result<RegionCode, ClassifierError> => {
  const trimmed = input.trim();
  return regionPattern.test(trimmed)
    ? ok(trimmed as RegionCode)
    : err({ kind: 'classifier.malformed_region', input });
};

const hierarchyDigits = (code: Okpd2Code): string => code.replaceAll('.', '');

export const okpd2Covers = (ancestor: Okpd2Code, candidate: Okpd2Code): boolean =>
  hierarchyDigits(candidate).startsWith(hierarchyDigits(ancestor));
