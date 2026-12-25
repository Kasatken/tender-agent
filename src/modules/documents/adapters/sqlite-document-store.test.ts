import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inMemoryDatabase, openDatabase } from '../../../platform/sqlite.ts';
import type { DocumentText } from '../application/ports.ts';
import { documentSchema, SqliteDocumentStore } from './sqlite-document-store.ts';

const create = () => new SqliteDocumentStore(openDatabase(inMemoryDatabase, [documentSchema]));

const notice: DocumentText = {
  documentId: 'notice',
  name: 'Извещение',
  pages: ['Первая', '', 'Третья'],
  pagination: 'exact',
  unreadPages: [2],
};
const draft: DocumentText = {
  documentId: 'draft',
  name: 'Проект контракта',
  pages: ['Условия'],
  pagination: 'approximate',
  unreadPages: [],
};

describe('sqlite document store', () => {
  it('returns documents in the requested order with pages in the original order', async () => {
    const store = create();
    await store.save([notice, draft]);
    assert.deepEqual(await store.load(['draft', 'missing', 'notice']), [draft, notice]);
  });

  it('describes documents without loading their text', async () => {
    const store = create();
    await store.save([notice]);
    const summaries = await store.describe(['notice', 'missing']);
    assert.deepEqual(
      [...summaries.values()],
      [
        {
          documentId: 'notice',
          name: 'Извещение',
          pagination: 'exact',
          pageCount: 3,
          unreadPages: [2],
        },
      ],
    );
  });

  it('replaces the whole text when a document is saved again', async () => {
    const store = create();
    await store.save([notice]);
    const shorter = { ...notice, name: 'Извещение, ред. 2', pages: ['Одна'], unreadPages: [] };
    await store.save([shorter]);
    assert.deepEqual(await store.load(['notice']), [shorter]);
  });

  it('stores text in NFC, as quote verification expects', async () => {
    const store = create();
    const decomposed = 'и\u0306од';
    await store.save([{ ...draft, pages: [decomposed] }]);
    assert.deepEqual((await store.load(['draft']))[0]?.pages, ['йод']);
  });

  it('keeps databases created before attachments existed', () => {
    const [first = ''] = documentSchema.steps;
    const database = openDatabase(inMemoryDatabase, [{ ...documentSchema, steps: [first] }]);
    database.exec(`INSERT INTO documents VALUES ('old', 'Старый')`);
    for (const step of documentSchema.steps.slice(1)) {
      database.exec(step);
    }
    const row = database.prepare('SELECT * FROM documents').get();
    assert.deepEqual(
      { ...row },
      {
        id: 'old',
        name: 'Старый',
        pagination: 'exact',
        unread_pages: '[]',
      },
    );
  });
});

describe('sqlite attachments', () => {
  it('lists documents of each tender in the order they were added', async () => {
    const store = create();
    await store.save([notice, draft]);
    await store.attach('44-FZ:1', 'notice');
    await store.attach('44-FZ:1', 'draft');
    await store.attach('44-FZ:1', 'notice');
    await store.attach('44-FZ:2', 'draft');
    assert.deepEqual(
      [...(await store.listAttachments())],
      [
        ['44-FZ:1', ['notice', 'draft']],
        ['44-FZ:2', ['draft']],
      ],
    );
  });

  it('deletes the text together with its last attachment and nothing else', async () => {
    const store = create();
    await store.save([notice, draft]);
    await store.attach('44-FZ:1', 'draft');
    await store.attach('44-FZ:2', 'draft');
    await store.detach('44-FZ:1', 'draft');
    assert.equal((await store.load(['draft'])).length, 1);
    await store.detach('44-FZ:1', 'notice');
    assert.equal((await store.load(['notice'])).length, 1);
    await store.detach('44-FZ:2', 'draft');
    assert.deepEqual(await store.load(['draft']), []);
    assert.equal((await store.listAttachments()).size, 0);
  });
});
