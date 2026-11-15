import type { ClassifierError, Okpd2Code, RegionCode } from '../../../kernel/classifiers.ts';
import { parseOkpd2, parseRegion } from '../../../kernel/classifiers.ts';
import type { Kopecks, MoneyError } from '../../../kernel/money.ts';
import { kopecks } from '../../../kernel/money.ts';
import type { Result } from '../../../kernel/result.ts';
import { collectResults, err, ok } from '../../../kernel/result.ts';
import { foldForSearch } from '../../../kernel/search-text.ts';

export const credentialKinds = [
  'license',
  'sro_membership',
  'certificate',
  'permit',
  'document',
] as const;
export type CredentialKind = (typeof credentialKinds)[number];

export type Credential = {
  readonly id: string;
  readonly kind: CredentialKind;
  readonly title: string;
  readonly matchTerms: readonly string[];
  readonly validUntil: Date | undefined;
};

export type NmckRange = { readonly min: Kopecks | undefined; readonly max: Kopecks | undefined };

export type CompanyProfile = {
  readonly tenantId: string;
  readonly okpd2: readonly Okpd2Code[];
  readonly ktru: readonly string[];
  readonly regions: readonly RegionCode[];
  readonly nmck: NmckRange;
  readonly keywords: readonly string[];
  readonly credentials: readonly Credential[];
};

export type CredentialInput = {
  readonly id: string;
  readonly kind: CredentialKind;
  readonly title: string;
  readonly matchTerms: readonly string[];
  readonly validUntil: Date | undefined;
};

export type ProfileInput = {
  readonly tenantId: string;
  readonly okpd2: readonly string[];
  readonly ktru: readonly string[];
  readonly regions: readonly string[];
  readonly nmckMinKopecks: number | undefined;
  readonly nmckMaxKopecks: number | undefined;
  readonly keywords: readonly string[];
  readonly credentials: readonly CredentialInput[];
};

export type ProfileError =
  | ClassifierError
  | MoneyError
  | { readonly kind: 'profile.empty_tenant' }
  | { readonly kind: 'profile.inverted_nmck_range' }
  | { readonly kind: 'profile.no_search_criteria' }
  | { readonly kind: 'profile.credential_without_terms'; readonly credentialId: string };

const optionalKopecks = (value: number | undefined): Result<Kopecks | undefined, MoneyError> =>
  value === undefined ? ok(undefined) : kopecks(value);

const cleanTerms = (terms: readonly string[]): readonly string[] => [
  ...new Set(terms.map(foldForSearch).filter((term) => term.length > 0)),
];

const buildCredential = (input: CredentialInput): Result<Credential, ProfileError> => {
  const matchTerms = cleanTerms([input.title, ...input.matchTerms]);
  return matchTerms.length === 0
    ? err({ kind: 'profile.credential_without_terms', credentialId: input.id })
    : ok({ ...input, matchTerms });
};

const buildRange = (input: ProfileInput): Result<NmckRange, ProfileError[]> => {
  const bounds = collectResults<Kopecks | undefined, ProfileError>([
    optionalKopecks(input.nmckMinKopecks),
    optionalKopecks(input.nmckMaxKopecks),
  ]);
  if (!bounds.ok) {
    return bounds;
  }
  const [min, max] = bounds.value;
  if (min !== undefined && max !== undefined && min > max) {
    return err([{ kind: 'profile.inverted_nmck_range' }]);
  }
  return ok({ min, max });
};

const structuralErrors = (input: ProfileInput, keywords: readonly string[]): ProfileError[] => [
  ...(input.tenantId.trim() === '' ? [{ kind: 'profile.empty_tenant' } as const] : []),
  ...(input.okpd2.length === 0 && input.ktru.length === 0 && keywords.length === 0
    ? [{ kind: 'profile.no_search_criteria' } as const]
    : []),
];

export const createProfile = (
  input: ProfileInput,
): Result<CompanyProfile, readonly ProfileError[]> => {
  const keywords = cleanTerms(input.keywords);
  const okpd2 = collectResults(input.okpd2.map(parseOkpd2));
  const regions = collectResults(input.regions.map(parseRegion));
  const credentials = collectResults(input.credentials.map(buildCredential));
  const range = buildRange(input);
  const errors: ProfileError[] = [
    ...structuralErrors(input, keywords),
    ...(okpd2.ok ? [] : okpd2.error),
    ...(regions.ok ? [] : regions.error),
    ...(credentials.ok ? [] : credentials.error),
    ...(range.ok ? [] : range.error),
  ];
  if (!okpd2.ok || !regions.ok || !credentials.ok || !range.ok || errors.length > 0) {
    return err(errors);
  }
  return ok({
    tenantId: input.tenantId,
    okpd2: okpd2.value,
    ktru: [...new Set(input.ktru.map((code) => code.trim()).filter((code) => code.length > 0))],
    regions: regions.value,
    nmck: range.value,
    keywords,
    credentials: credentials.value,
  });
};

export const isCredentialValidAt = (credential: Credential, moment: Date): boolean =>
  credential.validUntil === undefined || credential.validUntil.getTime() >= moment.getTime();

export const profileToInput = (profile: CompanyProfile): ProfileInput => ({
  tenantId: profile.tenantId,
  okpd2: [...profile.okpd2],
  ktru: [...profile.ktru],
  regions: [...profile.regions],
  nmckMinKopecks: profile.nmck.min,
  nmckMaxKopecks: profile.nmck.max,
  keywords: [...profile.keywords],
  credentials: profile.credentials.map((credential) => ({
    ...credential,
    matchTerms: [...credential.matchTerms],
  })),
});
