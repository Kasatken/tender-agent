import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Kopecks } from '../../../kernel/money.ts';
import { compareTerms } from './tender-changes.ts';
import type { Tender } from './tender.ts';

const tender = (overrides: Partial<Tender> = {}): Tender => ({
  key: { law: '44-FZ', registryNumber: '1', version: 1 },
  title: 'Поставка ноутбуков',
  customer: { inn: '7700000000', name: 'Школа', regionCode: undefined },
  nmck: 1_000_00 as Kopecks,
  okpd2: [],
  ktru: [],
  deliveryRegionCodes: [],
  publishedAt: new Date('2026-12-20T07:00:00Z'),
  applicationDeadline: new Date('2026-12-29T06:00:00Z'),
  applicationSecurity: 10_00 as Kopecks,
  contractSecurity: undefined,
  documents: [],
  sourceUrl: 'https://example.test/1',
  contentHash: 'a',
  ...overrides,
});

describe('compareTerms', () => {
  it('names every changed term with both values, the deadline first', () => {
    const after = tender({
      applicationDeadline: new Date('2027-01-12T07:00:00Z'),
      nmck: 900_00 as Kopecks,
      applicationSecurity: undefined,
      contractSecurity: 45_00 as Kopecks,
    });
    assert.deepEqual(compareTerms(tender(), after), [
      {
        kind: 'deadline',
        before: new Date('2026-12-29T06:00:00Z'),
        after: new Date('2027-01-12T07:00:00Z'),
      },
      { kind: 'nmck', before: 1_000_00, after: 900_00 },
      { kind: 'application_security', before: 10_00, after: undefined },
      { kind: 'contract_security', before: undefined, after: 45_00 },
    ]);
  });

  it('stays silent when only the wording or the version changed', () => {
    const key = { ...tender().key, version: 2 };
    const sameMoment = new Date('2026-12-29T09:00:00+03:00');
    const after = tender({ key, contentHash: 'b', applicationDeadline: sameMoment });
    assert.deepEqual(compareTerms(tender(), after), []);
  });
});
