import type {
  AnalysisDraft,
  Citation,
  Deadline,
  RequiredDocument,
  Requirement,
  RiskFlag,
  Security,
} from './analysis.ts';
import { deadlineKinds, requirementCategories, riskCodes, securityKinds } from './analysis.ts';

export const draftSchemaVersion = '1';

const maxItemsPerSection = 60;
const maxStatementLength = 500;
const maxQuoteLength = 2000;

const citationSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['documentId', 'page', 'quote'],
  properties: {
    documentId: { type: 'string' },
    page: { type: 'integer' },
    quote: { type: 'string' },
  },
} as const;

const objectOf = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

const listOf = (properties: Record<string, unknown>) => ({
  type: 'array',
  items: objectOf({ ...properties, citation: citationSchema }),
});

export const analysisDraftJsonSchema = objectOf({
  requirements: listOf({
    category: { type: 'string', enum: requirementCategories },
    statement: { type: 'string' },
  }),
  documents: listOf({ name: { type: 'string' }, mandatory: { type: 'boolean' } }),
  deadlines: listOf({ kind: { type: 'string', enum: deadlineKinds }, at: { type: 'string' } }),
  securities: listOf({
    kind: { type: 'string', enum: securityKinds },
    amountKopecks: { type: ['integer', 'null'] },
    percent: { type: ['number', 'null'] },
  }),
  risks: listOf({ code: { type: 'string', enum: riskCodes }, statement: { type: 'string' } }),
});

export type ParsedDraft = {
  readonly draft: AnalysisDraft;
  readonly dropped: number;
  readonly droppedMandatory: number;
};

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  allowed.find((item) => item === value);

const text = (value: unknown, limit: number): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > limit ? undefined : trimmed;
};

const nonNegative = (value: unknown, integer: boolean): number | undefined | null => {
  if (value === null || value === undefined) {
    return undefined;
  }
  const valid =
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    (!integer || Number.isSafeInteger(value));
  return valid ? value : null;
};

const parseCitation = (raw: unknown): Citation | undefined => {
  if (!isRecord(raw)) {
    return undefined;
  }
  const documentId = text(raw['documentId'], 200);
  const quote = text(raw['quote'], maxQuoteLength);
  const page = raw['page'];
  return documentId !== undefined &&
    quote !== undefined &&
    typeof page === 'number' &&
    Number.isSafeInteger(page) &&
    page >= 1
    ? { documentId, page, quote }
    : undefined;
};

type ItemParser<T> = (raw: Raw, citation: Citation) => T | undefined;

const parseRequirement: ItemParser<Requirement<Citation>> = (raw, citation) => {
  const category = oneOf(requirementCategories, raw['category']);
  const statement = text(raw['statement'], maxStatementLength);
  return category === undefined || statement === undefined
    ? undefined
    : { category, statement, citation };
};

const parseDocument: ItemParser<RequiredDocument<Citation>> = (raw, citation) => {
  const name = text(raw['name'], maxStatementLength);
  return name === undefined || typeof raw['mandatory'] !== 'boolean'
    ? undefined
    : { name, mandatory: raw['mandatory'], citation };
};

const parseDeadline: ItemParser<Deadline<Citation, string>> = (raw, citation) => {
  const kind = oneOf(deadlineKinds, raw['kind']);
  const at = text(raw['at'], 64);
  return kind === undefined || at === undefined ? undefined : { kind, at, citation };
};

const parseSecurity: ItemParser<Security<Citation>> = (raw, citation) => {
  const kind = oneOf(securityKinds, raw['kind']);
  const amountKopecks = nonNegative(raw['amountKopecks'], true);
  const percent = nonNegative(raw['percent'], false);
  if (kind === undefined || amountKopecks === null || percent === null) {
    return undefined;
  }
  return { kind, amountKopecks, percent, citation };
};

const parseRisk: ItemParser<RiskFlag<Citation>> = (raw, citation) => {
  const code = oneOf(riskCodes, raw['code']);
  const statement = text(raw['statement'], maxStatementLength);
  return code === undefined || statement === undefined ? undefined : { code, statement, citation };
};

type SectionResult<T> = { readonly items: readonly T[]; readonly dropped: number };

const parseSection = <T>(raw: unknown, parseItem: ItemParser<T>): SectionResult<T> => {
  if (!Array.isArray(raw)) {
    return { items: [], dropped: raw === undefined ? 0 : 1 };
  }
  const items: T[] = [];
  for (const entry of raw.slice(0, maxItemsPerSection)) {
    const citation = isRecord(entry) ? parseCitation(entry['citation']) : undefined;
    const item = isRecord(entry) && citation !== undefined ? parseItem(entry, citation) : undefined;
    if (item !== undefined) {
      items.push(item);
    }
  }
  return { items, dropped: raw.length - items.length };
};

export const parseAnalysisDraft = (raw: unknown): ParsedDraft | undefined => {
  if (!isRecord(raw)) {
    return undefined;
  }
  const requirements = parseSection(raw['requirements'], parseRequirement);
  const documents = parseSection(raw['documents'], parseDocument);
  const deadlines = parseSection(raw['deadlines'], parseDeadline);
  const securities = parseSection(raw['securities'], parseSecurity);
  const risks = parseSection(raw['risks'], parseRisk);
  return {
    draft: {
      requirements: requirements.items,
      documents: documents.items,
      deadlines: deadlines.items,
      securities: securities.items,
      risks: risks.items,
    },
    dropped:
      requirements.dropped +
      documents.dropped +
      deadlines.dropped +
      securities.dropped +
      risks.dropped,
    droppedMandatory: requirements.dropped + documents.dropped,
  };
};
