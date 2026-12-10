import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTripsRepository } from '../../trip/js/data/trips-repository.js';
import { createLocalTripsRepository, LOCAL_TRIP_KEY } from '../../trip/js/data/local-trips-repository.js';
import { memoryStorage, ApiError } from './helpers.js';

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m);
const stop = (placeId, d, h) => ({ placeId, arriveAt: at(d, h), leaveAt: at(d, h, 45) });
const INPUT = { name: 'Hải Phòng', startAt: at(11, 9, 30), endAt: at(12, 15), rest: { v: 3, checkOut: '12:00', breaks: [] } };

test('API repository: itinerary calls map to trips.list / get / save / activate / delete', async () => {
  const calls = [];
  const client = {
    get: async (action, params) => (calls.push(['GET', action, params]), { action }),
    post: async (action, payload) => (calls.push(['POST', action, payload]), { tripId: 't1' }),
  };
  const repo = createTripsRepository({ client, queue: { enqueue: async () => {}, flush: async () => {} } });
  await repo.list();
  await repo.get('t1');
  await repo.save({ ...INPUT, stops: [stop('a', 11, 10)] });
  await repo.save({ tripId: 't1', ...INPUT, stops: [stop('a', 11, 10)] });
  await repo.activate('t1');
  await repo.remove('t1');
  await repo.create({ ...INPUT, stops: [stop('a', 11, 10)] });
  const s = { placeId: 'a', plannedArrive: '2026-12-11T10:00:00+07:00', plannedLeave: '2026-12-11T10:45:00+07:00' };
  const base = { name: 'Hải Phòng', startAt: '2026-12-11T09:30:00+07:00', endAt: '2026-12-12T15:00:00+07:00', rest: INPUT.rest, stops: [s] };
  assert.deepEqual(calls, [
    ['GET', 'trips.list', undefined],
    ['GET', 'trips.get', { tripId: 't1' }],
    ['POST', 'trips.save', base],
    ['POST', 'trips.save', { tripId: 't1', ...base }],
    ['POST', 'trips.activate', { tripId: 't1' }],
    ['POST', 'trips.delete', { tripId: 't1' }],
    ['POST', 'trips.create', base],
  ]);
});

const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof ApiError && e.code === code);

test('demo repository: save / list / get / activate / delete like the backend', async () => {
  const repo = createLocalTripsRepository({ storage: memoryStorage() });
  const a = await repo.save({ ...INPUT, stops: [stop('a', 11, 10), stop('b', 11, 12)] });
  const b = await repo.save({ ...INPUT, name: '  ', stops: [stop('c', 11, 10)] });
  let list = await repo.list();
  assert.deepEqual(list.map((t) => [t.tripId, t.name, t.status, t.stopCount]), [[b.tripId, 'Chuyến 11/12', 'planned', 1], [a.tripId, 'Hải Phòng', 'planned', 2]]);
  const got = await repo.get(a.tripId);
  assert.deepEqual(got.stops.map((s) => [s.seq, s.placeId, s.plannedArrive]), [[1, 'a', '2026-12-11T10:00:00+07:00'], [2, 'b', '2026-12-11T12:00:00+07:00']]);
  assert.deepEqual(got.trip.restWindows, INPUT.rest);
  // Update replaces the stops.
  await repo.save({ tripId: a.tripId, ...INPUT, name: 'HP2', stops: [stop('d', 12, 9)] });
  assert.deepEqual((await repo.get(a.tripId)).stops.map((s) => s.placeId), ['d']);
  assert.equal((await repo.get(a.tripId)).trip.name, 'HP2');
  // Start: planned -> active; getActive shows it; an earlier active one is abandoned.
  await repo.create({ ...INPUT, stops: [stop('x', 11, 10)] });
  await repo.activate(a.tripId);
  const active = await repo.getActive();
  assert.equal(active.trip.tripId, a.tripId);
  assert.deepEqual(active.stops.map((s) => s.placeId), ['d']);
  list = await repo.list();
  assert.deepEqual(list.map((t) => t.status).sort(), ['abandoned', 'active', 'planned']);
  await rejects(repo.save({ tripId: a.tripId, ...INPUT, stops: [stop('a', 11, 10)] }), 'not_editable');
  await rejects(repo.activate(a.tripId), 'not_editable');
  await rejects(repo.remove(a.tripId), 'active_trip');
  // The on-trip flow still works on the activated trip.
  await repo.startStop({ tripId: a.tripId, seq: 1, at: at(12, 9) });
  await repo.finish(a.tripId);
  assert.equal((await repo.getActive()).trip, null);
  await repo.remove(a.tripId);
  await repo.remove(b.tripId);
  assert.deepEqual((await repo.list()).map((t) => t.status), ['abandoned']);
  await rejects(repo.get(b.tripId), 'not_found');
  await rejects(repo.remove(b.tripId), 'not_found');
});

test('demo repository keeps a trip saved by the older single-trip version', async () => {
  const storage = memoryStorage();
  const trip = { tripId: 'old', createdAt: '2026-12-01T08:00:00.000Z', startAt: '2026-12-01T09:00:00+07:00', endAt: '2026-12-01T20:00:00+07:00', restWindows: null, status: 'active', updatedAt: '2026-12-01T08:00:00.000Z' };
  storage.setItem(LOCAL_TRIP_KEY, JSON.stringify({ trip, stops: [{ tripId: 'old', seq: 1, placeId: 'p', plannedArrive: trip.startAt, plannedLeave: trip.endAt, actualStartedAt: '', actualDoneAt: '', cost: null, source: 'plan' }] }));
  const repo = createLocalTripsRepository({ storage });
  assert.equal((await repo.getActive()).trip.tripId, 'old');
  assert.deepEqual((await repo.list()).map((t) => [t.tripId, t.name]), [['old', 'Chuyến 01/12']]);
});
