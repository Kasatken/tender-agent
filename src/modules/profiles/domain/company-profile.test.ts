import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProfileInput } from './company-profile.ts';
import { createProfile, isCredentialValidAt } from './company-profile.ts';

const input = (overrides: Partial<ProfileInput> = {}): ProfileInput => ({
  tenantId: 'tenant-1',
  okpd2: ['26.20'],
  ktru: [],
  regions: ['77', '50'],
  nmckMinKopecks: 100_000_00,
  nmckMaxKopecks: 5_000_000_00,
  keywords: ['  Ноутбук ', 'ноутбук', 'Сервер'],
  credentials: [
    {
      id: 'lic-1',
      kind: 'license',
      title: 'Лицензия ФСТЭК на ТЗКИ',
      matchTerms: ['техническая защита конфиденциальной информации'],
      validUntil: new Date('2027-01-01T00:00:00Z'),
    },
  ],
  ...overrides,
});

describe('company profile', () => {
  it('normalizes keywords and credential terms', () => {
    const result = createProfile(input());
    assert.ok(result.ok);
    assert.deepEqual(result.value.keywords, ['ноутбук', 'сервер']);
    assert.deepEqual(result.value.credentials[0]?.matchTerms, [
      'лицензия фстэк на тзки',
      'техническая защита конфиденциальной информации',
    ]);
  });

  it('reports every problem at once', () => {
    const result = createProfile(
      input({
        tenantId: ' ',
        okpd2: ['bad'],
        regions: ['7'],
        nmckMinKopecks: 10,
        nmckMaxKopecks: 5,
      }),
    );
    assert.ok(!result.ok);
    assert.deepEqual(result.error.map((error) => error.kind).sort(), [
      'classifier.malformed_okpd2',
      'classifier.malformed_region',
      'profile.empty_tenant',
      'profile.inverted_nmck_range',
    ]);
  });

  it('requires at least one search criterion', () => {
    const result = createProfile(input({ okpd2: [], ktru: [], keywords: ['  '] }));
    assert.ok(!result.ok);
    assert.deepEqual(
      result.error.map((error) => error.kind),
      ['profile.no_search_criteria'],
    );
  });

  it('checks credential validity at a given moment', () => {
    const result = createProfile(input());
    assert.ok(result.ok);
    const [license] = result.value.credentials;
    assert.ok(license !== undefined);
    assert.equal(isCredentialValidAt(license, new Date('2026-12-31T00:00:00Z')), true);
    assert.equal(isCredentialValidAt(license, new Date('2027-01-02T00:00:00Z')), false);
  });
});
