import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlacesRepository, PLACES_KEY } from '../../trip/js/data/places-repository.js';
import { NetworkError } from '../../trip/js/data/apps-script-client.js';
import { HEADERS } from '../fixtures/sheet-v1-rows.js';
import { memoryStorage, throwingStorage } from './helpers.js';

const rowArr = (id, name) => HEADERS.map((h) => ({ id, 'Must try': name, 'Danh mục': 'Ăn' })[h] ?? '');
const data = (rev, ...rows) => ({ headers: HEADERS, rows, rev });
const clientReturning = (...results) => ({
  get: async () => {
    const r = results.shift();
    if (r instanceof Error) throw r;
    return r;
  },
});

test('cached() is null on empty storage', () => {
  assert.equal(createPlacesRepository({ client: clientReturning(), storage: memoryStorage() }).cached(), null);
});

test('refresh maps and caches; same rev -> changed:false; new rev -> changed:true', async () => {
  const storage = memoryStorage();
  const repo = createPlacesRepository({
    storage,
    client: clientReturning(data('r1', rowArr('a', 'Phở')), data('r1', rowArr('a', 'Phở')), data('r2', rowArr('a', 'Bún'), rowArr('b', 'Chè'))),
  });
  const first = await repo.refresh();
  assert.equal(first.changed, true);
  assert.equal(first.places[0].name, 'Phở');
  assert.equal(JSON.parse(storage.getItem(PLACES_KEY)).rev, 'r1');
  assert.deepEqual(repo.cached().map((p) => p.id), ['a']);
  const same = await repo.refresh();
  assert.equal(same.changed, false);
  assert.equal(same.places.length, 1);
  const next = await repo.refresh();
  assert.equal(next.changed, true);
  assert.deepEqual(repo.cached().map((p) => p.id), ['a', 'b']);
});

test('network failure with cache present rejects but cache survives', async () => {
  const repo = createPlacesRepository({
    storage: memoryStorage(),
    client: clientReturning(data('r1', rowArr('a', 'Phở')), new NetworkError()),
  });
  await repo.refresh();
  await assert.rejects(repo.refresh(), (e) => e instanceof NetworkError);
  assert.equal(repo.cached().length, 1);
});

test('corrupt cache is treated as empty', () => {
  const storage = memoryStorage();
  storage.setItem(PLACES_KEY, '{not json');
  assert.equal(createPlacesRepository({ client: clientReturning(), storage }).cached(), null);
});

test('throwing storage: works in memory', async () => {
  const repo = createPlacesRepository({ storage: throwingStorage(), client: clientReturning(data('r1', rowArr('a', 'Phở'))) });
  assert.equal(repo.cached(), null);
  assert.equal((await repo.refresh()).places.length, 1);
  assert.equal(repo.cached().length, 1);
});
