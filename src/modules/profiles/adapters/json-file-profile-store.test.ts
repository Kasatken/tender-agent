import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { updateProfile } from '../application/update-profile.ts';
import type { ProfileInput } from '../domain/company-profile.ts';
import { JsonFileProfileStore } from './json-file-profile-store.ts';

const directories: string[] = [];

const freshDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'profile-store-'));
  directories.push(directory);
  return directory;
};

after(async () => {
  await Promise.all(
    directories.map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

const input: ProfileInput = {
  tenantId: 'acme/1',
  okpd2: ['26.20'],
  ktru: [],
  regions: ['77'],
  nmckMinKopecks: 100_00,
  nmckMaxKopecks: undefined,
  keywords: ['Ноутбук'],
  credentials: [
    {
      id: 'c1',
      kind: 'license',
      title: 'Лицензия ФСТЭК',
      matchTerms: [],
      validUntil: new Date('2027-01-01T00:00:00Z'),
    },
  ],
};

describe('json file profile store', () => {
  it('round-trips a validated profile and leaves no temporary files', async () => {
    const directory = await freshDirectory();
    const store = new JsonFileProfileStore(directory);
    const saved = await updateProfile(store, input);
    assert.ok(saved.ok);
    const loaded = await store.load('acme/1');
    assert.deepEqual(loaded, saved.value);
    assert.deepEqual(await readdir(directory), ['profile-acme%2F1.json']);
  });

  it('returns nothing for an unknown tenant and refuses invalid input without saving', async () => {
    const directory = await freshDirectory();
    const store = new JsonFileProfileStore(directory);
    assert.equal(await store.load('nobody'), undefined);
    const rejected = await updateProfile(store, { ...input, okpd2: ['x'], keywords: [] });
    assert.equal(rejected.ok, false);
    assert.deepEqual(await readdir(directory), []);
  });

  it('keeps the profile readable only by the owner', async () => {
    const directory = join(await freshDirectory(), 'nested');
    await updateProfile(new JsonFileProfileStore(directory), input);
    const modeOf = async (path: string) => (await stat(path)).mode & 0o777;
    assert.equal(await modeOf(directory), 0o700);
    assert.equal(await modeOf(join(directory, 'profile-acme%2F1.json')), 0o600);
  });

  it('does not leak the content of a broken file into the error', async () => {
    const directory = await freshDirectory();
    await writeFile(join(directory, 'profile-t.json'), '{"keywords":["секрет" oops');
    await assert.rejects(new JsonFileProfileStore(directory).load('t'), (error: Error) => {
      assert.match(error.message, /not valid JSON/);
      assert.doesNotMatch(error.message, /секрет/);
      assert.equal(error.cause, undefined);
      return true;
    });
  });

  it('refuses a file with an unknown schema instead of guessing', async () => {
    const directory = await freshDirectory();
    await writeFile(join(directory, 'profile-t.json'), '{"schemaVersion":99}');
    await assert.rejects(new JsonFileProfileStore(directory).load('t'), /Unsupported profile file/);
  });
});
