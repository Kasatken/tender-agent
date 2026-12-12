import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProfileRepository } from '../application/ports.ts';
import type { CompanyProfile, CredentialInput, ProfileInput } from '../domain/company-profile.ts';
import { createProfile, credentialKinds, profileToInput } from '../domain/company-profile.ts';

const schemaVersion = 1;

type StoredCredential = Omit<CredentialInput, 'validUntil'> & {
  readonly validUntil: string | null;
};
type StoredProfile = Omit<ProfileInput, 'credentials' | 'nmckMinKopecks' | 'nmckMaxKopecks'> & {
  readonly schemaVersion: number;
  readonly nmckMinKopecks: number | null;
  readonly nmckMaxKopecks: number | null;
  readonly credentials: readonly StoredCredential[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const optionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

const optionalDate = (value: unknown): Date | undefined => {
  const date = typeof value === 'string' ? new Date(value) : undefined;
  return date === undefined || Number.isNaN(date.getTime()) ? undefined : date;
};

const isCredentialKind = (value: unknown): value is CredentialInput['kind'] =>
  typeof value === 'string' && (credentialKinds as readonly string[]).includes(value);

const toCredential = (value: unknown): CredentialInput | undefined =>
  isRecord(value) &&
  typeof value['id'] === 'string' &&
  typeof value['title'] === 'string' &&
  isCredentialKind(value['kind'])
    ? {
        id: value['id'],
        kind: value['kind'],
        title: value['title'],
        matchTerms: strings(value['matchTerms']),
        validUntil: optionalDate(value['validUntil']),
      }
    : undefined;

const parseJson = (tenantId: string, content: string): unknown => {
  try {
    return JSON.parse(content);
  } catch {
    throw new Error(`Profile file for tenant ${tenantId} is not valid JSON`);
  }
};

const toInput = (tenantId: string, raw: unknown): ProfileInput => {
  if (!isRecord(raw) || raw['schemaVersion'] !== schemaVersion) {
    throw new Error(`Unsupported profile file for tenant ${tenantId}`);
  }
  const credentials = Array.isArray(raw['credentials']) ? raw['credentials'] : [];
  return {
    tenantId,
    okpd2: strings(raw['okpd2']),
    ktru: strings(raw['ktru']),
    regions: strings(raw['regions']),
    nmckMinKopecks: optionalNumber(raw['nmckMinKopecks']),
    nmckMaxKopecks: optionalNumber(raw['nmckMaxKopecks']),
    keywords: strings(raw['keywords']),
    credentials: credentials
      .map(toCredential)
      .filter((item): item is CredentialInput => item !== undefined),
  };
};

const toStored = (profile: CompanyProfile): StoredProfile => {
  const input = profileToInput(profile);
  return {
    ...input,
    schemaVersion,
    nmckMinKopecks: input.nmckMinKopecks ?? null,
    nmckMaxKopecks: input.nmckMaxKopecks ?? null,
    credentials: input.credentials.map((credential) => ({
      ...credential,
      validUntil: credential.validUntil?.toISOString() ?? null,
    })),
  };
};

const isMissingFile = (error: unknown): boolean => isRecord(error) && error['code'] === 'ENOENT';

export class JsonFileProfileStore implements ProfileRepository {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  private pathFor(tenantId: string): string {
    return join(this.directory, `profile-${encodeURIComponent(tenantId)}.json`);
  }

  async load(tenantId: string): Promise<CompanyProfile | undefined> {
    let content: string;
    try {
      content = await readFile(this.pathFor(tenantId), 'utf8');
    } catch (error) {
      if (isMissingFile(error)) {
        return undefined;
      }
      throw error;
    }
    const created = createProfile(toInput(tenantId, parseJson(tenantId, content)));
    if (!created.ok) {
      const kinds = created.error.map((item) => item.kind).join(', ');
      throw new Error(`Stored profile for tenant ${tenantId} is invalid: ${kinds}`);
    }
    return created.value;
  }

  async save(profile: CompanyProfile): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const target = this.pathFor(profile.tenantId);
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(toStored(profile), null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await rename(temporary, target);
  }
}
