import type { Okpd2Code, RegionCode } from '../../../kernel/classifiers.ts';
import type { Kopecks } from '../../../kernel/money.ts';
import type { Result } from '../../../kernel/result.ts';
import { err, ok } from '../../../kernel/result.ts';

export const procurementLaws = ['44-FZ', '223-FZ'] as const;
export type ProcurementLaw = (typeof procurementLaws)[number];

export type TenderKey = {
  readonly law: ProcurementLaw;
  readonly registryNumber: string;
  readonly version: number;
};

export type TenderDocumentRef = {
  readonly documentId: string;
  readonly fileName: string;
  readonly url: string;
};

export type Customer = {
  readonly inn: string;
  readonly name: string;
  readonly regionCode: RegionCode | undefined;
};

export type Tender = {
  readonly key: TenderKey;
  readonly title: string;
  readonly customer: Customer;
  readonly nmck: Kopecks | undefined;
  readonly okpd2: readonly Okpd2Code[];
  readonly ktru: readonly string[];
  readonly deliveryRegionCodes: readonly RegionCode[];
  readonly publishedAt: Date;
  readonly applicationDeadline: Date | undefined;
  readonly applicationSecurity: Kopecks | undefined;
  readonly contractSecurity: Kopecks | undefined;
  readonly documents: readonly TenderDocumentRef[];
  readonly sourceUrl: string;
  readonly contentHash: string;
};

export type TenderKeyError =
  | { readonly kind: 'tender_key.unknown_law'; readonly input: string }
  | { readonly kind: 'tender_key.malformed_registry_number'; readonly input: string }
  | { readonly kind: 'tender_key.malformed_version'; readonly input: number };

const registryNumberPattern = /^\d{1,32}$/;

const isProcurementLaw = (input: string): input is ProcurementLaw =>
  (procurementLaws as readonly string[]).includes(input);

export const parseTenderKey = (input: {
  readonly law: string;
  readonly registryNumber: string;
  readonly version: number;
}): Result<TenderKey, TenderKeyError> => {
  if (!isProcurementLaw(input.law)) {
    return err({ kind: 'tender_key.unknown_law', input: input.law });
  }
  if (!registryNumberPattern.test(input.registryNumber)) {
    return err({ kind: 'tender_key.malformed_registry_number', input: input.registryNumber });
  }
  if (!Number.isSafeInteger(input.version) || input.version < 0) {
    return err({ kind: 'tender_key.malformed_version', input: input.version });
  }
  return ok({ law: input.law, registryNumber: input.registryNumber, version: input.version });
};

export const tenderKeyId = (key: TenderKey): string =>
  `${key.law}:${key.registryNumber}:${key.version}`;

export const procurementId = (key: TenderKey): string => `${key.law}:${key.registryNumber}`;
