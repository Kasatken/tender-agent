import { randomUUID } from 'node:crypto';
import { parseRubles } from '../../../kernel/money.ts';
import type {
  CompanyProfile,
  CredentialInput,
  ProfileInput,
} from '../../../modules/profiles/index.ts';
import { credentialKinds } from '../../../modules/profiles/index.ts';
import type { FieldError } from '../../presentation/labels.ts';
import { credentialKindLabels, regionNames } from '../../presentation/labels.ts';
import { isRecord } from './common.ts';

export type ProfileBody = Omit<ProfileInput, 'tenantId'>;

type Parsed<T> = { readonly value: T; readonly errors: readonly FieldError[] };

const maxListItems = 100;
const maxTermLength = 200;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const credentialId = /^[\w-]{1,64}$/;

const kopecksToRublesText = (kopecks: number | undefined): string | null => {
  if (kopecks === undefined) {
    return null;
  }
  const rubles = Math.trunc(kopecks / 100);
  const remainder = kopecks % 100;
  return remainder === 0 ? `${rubles}` : `${rubles},${String(remainder).padStart(2, '0')}`;
};

const moscowDateText = (moment: Date | undefined): string | null => {
  if (moment === undefined) {
    return null;
  }
  const moscowTime = new Date(moment.getTime() + 3 * 3_600_000);
  return moscowTime.toISOString().slice(0, 10);
};

export const profileDto = (profile: CompanyProfile) => ({
  okpd2: profile.okpd2,
  ktru: profile.ktru,
  regions: profile.regions,
  nmckMinRubles: kopecksToRublesText(profile.nmck.min),
  nmckMaxRubles: kopecksToRublesText(profile.nmck.max),
  keywords: profile.keywords,
  credentials: profile.credentials.map((credential) => ({
    id: credential.id,
    kind: credential.kind,
    title: credential.title,
    matchTerms: credential.matchTerms,
    validUntil: moscowDateText(credential.validUntil),
  })),
});

export const profileOptions = {
  credentialKinds: credentialKinds.map((kind) => ({
    value: kind,
    label: credentialKindLabels[kind],
  })),
  regions: Object.entries(regionNames).map(([value, label]) => ({ value, label })),
};

const valid = <T>(value: T): Parsed<T> => ({ value, errors: [] });

const invalid = <T>(value: T, field: string, message: string): Parsed<T> => ({
  value,
  errors: [{ field, message }],
});

const isShortString = (item: unknown): item is string =>
  typeof item === 'string' && item.length <= maxTermLength;

const parseStringList = (raw: unknown, field: string, maxItems = maxListItems) => {
  if (raw === undefined) {
    return valid<readonly string[]>([]);
  }
  if (!Array.isArray(raw) || raw.length > maxItems || !raw.every(isShortString)) {
    return invalid<readonly string[]>([], field, `Ожидается список строк, не больше ${maxItems}`);
  }
  const cleaned = raw.map((item) => item.trim()).filter((item) => item !== '');
  return valid<readonly string[]>(cleaned);
};

const isBlank = (raw: unknown): boolean =>
  raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');

const parseRublesField = (raw: unknown, field: string): Parsed<number | undefined> => {
  if (isBlank(raw)) {
    return valid(undefined);
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return invalid(undefined, field, 'Сумма должна быть числом');
  }
  const withoutSpaces = String(raw).replace(/[\s  ]/g, '');
  const parsed = parseRubles(withoutSpaces);
  if (!parsed.ok) {
    const example = 'Пример: 1500000 или 1500000,50';
    return invalid(undefined, field, `Сумма «${String(raw)}» записана неверно. ${example}`);
  }
  return valid(parsed.value);
};

const parseDateField = (raw: unknown, field: string): Parsed<Date | undefined> => {
  if (isBlank(raw)) {
    return valid(undefined);
  }
  if (typeof raw !== 'string' || !isoDate.test(raw)) {
    return invalid(undefined, field, 'Дата должна быть в формате ГГГГ-ММ-ДД');
  }
  const endOfMoscowDay = new Date(`${raw}T23:59:59+03:00`);
  if (Number.isNaN(endOfMoscowDay.getTime())) {
    return invalid(undefined, field, 'Такой даты не существует');
  }
  return valid(endOfMoscowDay);
};

const isCredentialKind = (value: unknown): value is CredentialInput['kind'] =>
  typeof value === 'string' && (credentialKinds as readonly string[]).includes(value);

const parseCredential = (raw: unknown, index: number): Parsed<CredentialInput | undefined> => {
  const field = `credentials.${index}`;
  if (!isRecord(raw) || !isCredentialKind(raw['kind']) || typeof raw['title'] !== 'string') {
    return invalid(undefined, field, 'У документа должны быть тип и название');
  }
  const terms = parseStringList(raw['matchTerms'], `${field}.matchTerms`, 20);
  const validUntil = parseDateField(raw['validUntil'], `${field}.validUntil`);
  const rawId = raw['id'];
  const id = typeof rawId === 'string' && credentialId.test(rawId) ? rawId : randomUUID();
  const credential: CredentialInput = {
    id,
    kind: raw['kind'],
    title: raw['title'].trim().slice(0, maxTermLength),
    matchTerms: terms.value,
    validUntil: validUntil.value,
  };
  return { value: credential, errors: [...terms.errors, ...validUntil.errors] };
};

const emptyBody: ProfileBody = {
  okpd2: [],
  ktru: [],
  regions: [],
  keywords: [],
  nmckMinKopecks: undefined,
  nmckMaxKopecks: undefined,
  credentials: [],
};

export const parseProfileBody = (body: unknown): Parsed<ProfileBody> => {
  if (!isRecord(body)) {
    return invalid(emptyBody, 'body', 'Ожидается JSON-объект профиля');
  }
  const okpd2 = parseStringList(body['okpd2'], 'okpd2');
  const ktru = parseStringList(body['ktru'], 'ktru');
  const regions = parseStringList(body['regions'], 'regions');
  const keywords = parseStringList(body['keywords'], 'keywords');
  const nmckMin = parseRublesField(body['nmckMinRubles'], 'nmckMin');
  const nmckMax = parseRublesField(body['nmckMaxRubles'], 'nmckMax');
  const rawCredentials = Array.isArray(body['credentials']) ? body['credentials'] : [];
  const credentials = rawCredentials.slice(0, maxListItems).map(parseCredential);
  const parsedCredentials = credentials
    .map((credential) => credential.value)
    .filter((credential): credential is CredentialInput => credential !== undefined);
  const allFields = [okpd2, ktru, regions, keywords, nmckMin, nmckMax, ...credentials];
  return {
    value: {
      okpd2: okpd2.value,
      ktru: ktru.value,
      regions: regions.value,
      keywords: keywords.value,
      nmckMinKopecks: nmckMin.value,
      nmckMaxKopecks: nmckMax.value,
      credentials: parsedCredentials,
    },
    errors: allFields.flatMap((field) => field.errors),
  };
};
