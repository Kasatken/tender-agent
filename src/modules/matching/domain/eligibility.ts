import type { RegionCode } from '../../../kernel/classifiers.ts';
import { okpd2Covers } from '../../../kernel/classifiers.ts';
import type { Tender } from '../../ingestion/index.ts';
import type { CompanyProfile } from '../../profiles/index.ts';

export type EligibilityFailure =
  | { readonly kind: 'eligibility.deadline_passed'; readonly deadline: Date }
  | { readonly kind: 'eligibility.below_nmck_range' }
  | { readonly kind: 'eligibility.above_nmck_range' }
  | { readonly kind: 'eligibility.region_mismatch' }
  | { readonly kind: 'eligibility.classifier_mismatch' };

export type ClassifierHit =
  | { readonly kind: 'okpd2'; readonly profileCode: string; readonly tenderCode: string }
  | { readonly kind: 'ktru'; readonly code: string };

export const classifierHits = (
  tender: Tender,
  profile: CompanyProfile,
): readonly ClassifierHit[] => [
  ...profile.okpd2.flatMap((profileCode) =>
    tender.okpd2
      .filter((tenderCode) => okpd2Covers(profileCode, tenderCode))
      .map((tenderCode) => ({ kind: 'okpd2' as const, profileCode, tenderCode })),
  ),
  ...tender.ktru
    .filter((code) => profile.ktru.includes(code))
    .map((code) => ({ kind: 'ktru' as const, code })),
];

const tenderRegions = (tender: Tender): readonly RegionCode[] => [
  ...(tender.customer.regionCode === undefined ? [] : [tender.customer.regionCode]),
  ...tender.deliveryRegionCodes,
];

const deadlineFailure = (tender: Tender, now: Date): EligibilityFailure[] =>
  tender.applicationDeadline !== undefined && tender.applicationDeadline.getTime() <= now.getTime()
    ? [{ kind: 'eligibility.deadline_passed', deadline: tender.applicationDeadline }]
    : [];

const nmckFailure = (tender: Tender, profile: CompanyProfile): EligibilityFailure[] => {
  if (tender.nmck === undefined) {
    return [];
  }
  if (profile.nmck.min !== undefined && tender.nmck < profile.nmck.min) {
    return [{ kind: 'eligibility.below_nmck_range' }];
  }
  return profile.nmck.max !== undefined && tender.nmck > profile.nmck.max
    ? [{ kind: 'eligibility.above_nmck_range' }]
    : [];
};

const regionFailure = (tender: Tender, profile: CompanyProfile): EligibilityFailure[] => {
  const regions = tenderRegions(tender);
  if (profile.regions.length === 0 || regions.length === 0) {
    return [];
  }
  return regions.some((region) => profile.regions.includes(region))
    ? []
    : [{ kind: 'eligibility.region_mismatch' }];
};

const classifierFailure = (
  profile: CompanyProfile,
  hits: readonly ClassifierHit[],
): EligibilityFailure[] => {
  const profileHasCodes = profile.okpd2.length > 0 || profile.ktru.length > 0;
  return profileHasCodes && hits.length === 0 ? [{ kind: 'eligibility.classifier_mismatch' }] : [];
};

export type EligibilityAssessment = {
  readonly failures: readonly EligibilityFailure[];
  readonly hits: readonly ClassifierHit[];
};

export const assessEligibility = (
  tender: Tender,
  profile: CompanyProfile,
  now: Date,
): EligibilityAssessment => {
  const hits = classifierHits(tender, profile);
  return {
    hits,
    failures: [
      ...deadlineFailure(tender, now),
      ...nmckFailure(tender, profile),
      ...regionFailure(tender, profile),
      ...classifierFailure(profile, hits),
    ],
  };
};

export const checkEligibility = (
  tender: Tender,
  profile: CompanyProfile,
  now: Date,
): readonly EligibilityFailure[] => assessEligibility(tender, profile, now).failures;
