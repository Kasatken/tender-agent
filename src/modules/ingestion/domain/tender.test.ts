import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTenderKey, procurementId, tenderKeyId } from './tender.ts';
import { decideVersionWrite, shouldPromoteToCurrent } from './version-upsert.ts';

describe('tender key', () => {
  it('accepts both laws and builds stable identifiers', () => {
    const parsed = parseTenderKey({ law: '223-FZ', registryNumber: '32400000001', version: 3 });
    assert.ok(parsed.ok);
    assert.equal(tenderKeyId(parsed.value), '223-FZ:32400000001:3');
    assert.equal(procurementId(parsed.value), '223-FZ:32400000001');
  });

  it('rejects unknown laws, non-digit numbers and invalid versions', () => {
    assert.equal(parseTenderKey({ law: '94-FZ', registryNumber: '1', version: 0 }).ok, false);
    assert.equal(parseTenderKey({ law: '44-FZ', registryNumber: '12a', version: 0 }).ok, false);
    assert.equal(parseTenderKey({ law: '44-FZ', registryNumber: '1', version: -1 }).ok, false);
    assert.equal(parseTenderKey({ law: '44-FZ', registryNumber: '1', version: 1.5 }).ok, false);
  });
});

describe('version upsert decisions', () => {
  it('inserts unknown versions, updates changed ones and skips identical ones', () => {
    assert.equal(decideVersionWrite(undefined, 'h'), 'insert');
    assert.equal(decideVersionWrite('h', 'h'), 'unchanged');
    assert.equal(decideVersionWrite('h', 'g'), 'update');
  });

  it('promotes only versions not older than the current one', () => {
    assert.equal(shouldPromoteToCurrent(undefined, 0), true);
    assert.equal(shouldPromoteToCurrent(2, 3), true);
    assert.equal(shouldPromoteToCurrent(2, 2), true);
    assert.equal(shouldPromoteToCurrent(2, 1), false);
  });
});
