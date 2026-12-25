import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import { documentSchema, SqliteDocumentStore } from './sqlite-document-store.ts';

const create = () => new SqliteDocumentStore(openDatabase(inMemoryDatabase, [documentSchema]));

const notice = { documentId: 'notice', name: 'Извещение', pages: ['Первая', 'Вторая', 'Третья'] };
const draft = { documentId: 'draft', name: 'Проект контракта', pages: ['Условия'] };

describe('sqlite document store', () => {
  it('returns documents in the requested order with pages in the original order', async () => {
    const store = create();
    await store.save([notice, draft]);
    assert.deepEqual(await store.load(['draft', 'missing', 'notice']), [draft, notice]);
    assert.deepEqual([...(await store.names(['notice', 'missing']))], [['notice', 'Извещение']]);
  });

  it('replaces the whole text when a document is saved again', async () => {
    const store = create();
    await store.save([notice]);
    const shorter = { ...notice, name: 'Извещение, ред. 2', pages: ['Одна страница'] };
    await store.save([shorter]);
    assert.deepEqual(await store.load(['notice']), [shorter]);
  });

  it('stores text in NFC, as quote verification expects', async () => {
    const store = create();
    const decomposed = 'и\u0306од';
    await store.save([{ ...draft, pages: [decomposed] }]);
    assert.deepEqual((await store.load(['draft']))[0]?.pages, ['йод']);
  });
});
