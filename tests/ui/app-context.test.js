import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppContext } from '../../trip/js/app-context.js';
import { PLACES_KEY } from '../../trip/js/data/places-repository.js';
import { LOCAL_TRIPS_KEY } from '../../trip/js/data/local-trips-repository.js';
import { DEMO_ROWS } from '../fixtures/hp-rows.js';
import { memoryStorage } from '../data/helpers.js';

test('demo mode: places come from the sheet fixture without any fetch', async () => {
  const fetch = () => assert.fail('demo mode must not fetch');
  const ctx = await createAppContext({ demo: true, fetch, storage: memoryStorage() });
  assert.equal(ctx.demo, true);
  assert.equal(ctx.configured, true);
  const { places } = await ctx.places.refresh();
  assert.equal(places.length, DEMO_ROWS.length); // edge-case rows + realistic v2 rows
  assert.equal(places[0].id, 'p-001');
});

test('demo mode keeps its data under demo-prefixed keys', async () => {
  const storage = memoryStorage();
  const ctx = await createAppContext({ demo: true, fetch: null, storage });
  await ctx.places.refresh();
  const { tripId } = await ctx.trips.create({ startAt: new Date(), endAt: new Date(Date.now() + 3600e3), rest: null, stops: [] });
  assert.ok(tripId);
  assert.equal(storage.getItem(PLACES_KEY), null);
  assert.equal(storage.getItem(LOCAL_TRIPS_KEY), null);
  assert.notEqual(storage.getItem(`demo.${LOCAL_TRIPS_KEY}`), null);
  assert.equal((await ctx.trips.getActive()).trip.tripId, tripId);
});

test('real mode with an empty API URL reports not configured', async () => {
  const ctx = await createAppContext({ demo: false, fetch: () => assert.fail('no fetch'), storage: memoryStorage(), apiUrl: '' });
  assert.equal(ctx.demo, false);
  assert.equal(ctx.configured, false);
});
