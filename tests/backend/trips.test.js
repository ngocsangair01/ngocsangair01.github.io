import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSheet, loadBackend } from './fake-sheets.js';

// Saved itineraries (spec 2026-12-11): trips.list / get / save / activate / delete over an in-memory sheet.
const OLD_TRIPS_HEADERS = ['tripId', 'createdAt', 'startAt', 'endAt', 'restWindows', 'status', 'updatedAt'];
const STOPS_HEADERS = ['tripId', 'seq', 'placeId', 'plannedArrive', 'plannedLeave', 'actualStartedAt', 'actualDoneAt', 'cost', 'source'];
const iso = (d, h, m = 0) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+07:00`;
const S = (placeId, d, h) => ({ placeId, plannedArrive: iso(d, h), plannedLeave: iso(d, h, 45) });
const BASE = { startAt: iso(11, 9, 30), endAt: iso(12, 15), rest: { v: 3, checkOut: '12:00', breaks: [] } };

// An old sheet: one done trip and one active trip with stops, no `name` column.
function setup() {
  const trips = fakeSheet('Trips', [
    [...OLD_TRIPS_HEADERS],
    ['old-done', '2026-12-01T08:00:00+07:00', iso(1, 9), iso(1, 20), '', 'done', '2026-12-01T20:00:00+07:00'],
    ['old-active', '2026-12-05T08:00:00+07:00', iso(5, 9), iso(6, 20), '', 'active', '2026-12-05T08:00:00+07:00'],
  ]);
  const stops = fakeSheet('TripStops', [
    [...STOPS_HEADERS],
    ['old-done', '1', 'p1', iso(1, 10), iso(1, 11), iso(1, 10), iso(1, 11), '50000', 'plan'],
    ['old-active', '1', 'p2', iso(5, 10), iso(5, 11), '', '', '', 'plan'],
    ['old-active', '2', 'p3', iso(5, 12), iso(5, 13), '', '', '', 'plan'],
  ]);
  const api = loadBackend({ Trips: trips, TripStops: stops });
  return { ...api, trips, stops };
}

test('routes: list/get are open GETs; save/activate/delete need the token', () => {
  const { get, post } = setup();
  assert.equal(get('trips.list').ok, true);
  for (const action of ['trips.save', 'trips.activate', 'trips.delete']) {
    assert.deepEqual(post(action, {}, 'x'), { ok: false, error: 'unauthorized', version: 1 });
    assert.equal(get(action).error, 'unknown_action');
  }
});

test('the name header is added at the end when missing, without touching other cells', () => {
  const { post, trips, stops } = setup();
  const before = JSON.stringify(trips.data.slice(1));
  const stopsBefore = JSON.stringify(stops.data);
  const r = post('trips.save', { ...BASE, name: 'Hải Phòng', stops: [S('a', 11, 10)] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(trips.data[0], [...OLD_TRIPS_HEADERS, 'name']);
  assert.equal(JSON.stringify(trips.data.slice(1, 3).map((row) => row.slice(0, 7))), before);
  assert.ok(trips.writes.every(([row, col]) => row === 1 ? col === 8 : row === 4), JSON.stringify(trips.writes));
  assert.equal(JSON.stringify(stops.data.slice(0, 4)), stopsBefore);
  // Second write: header already there, not added again.
  post('trips.save', { ...BASE, stops: [S('b', 11, 10)] });
  assert.deepEqual(trips.data[0], [...OLD_TRIPS_HEADERS, 'name']);
});

test('trips.save creates a planned trip; name is trimmed, defaults to "Chuyến dd/mm", max 80', () => {
  const { get, post } = setup();
  const a = post('trips.save', { ...BASE, name: '  Hải Phòng 2N1Đ  ', stops: [S('a', 11, 10), S('b', 11, 12)] }).data;
  const b = post('trips.save', { ...BASE, name: '   ', stops: [S('c', 11, 10)] }).data;
  const c = post('trips.save', { ...BASE, stops: [S('c', 11, 10)] }).data;
  assert.ok(a.tripId && a.updatedAt);
  const got = get('trips.get', { tripId: a.tripId }).data;
  assert.equal(got.trip.status, 'planned');
  assert.equal(got.trip.name, 'Hải Phòng 2N1Đ');
  assert.deepEqual(got.trip.restWindows, BASE.rest);
  assert.deepEqual(got.stops.map((s) => [s.seq, s.placeId, s.source]), [[1, 'a', 'plan'], [2, 'b', 'plan']]);
  assert.equal(get('trips.get', { tripId: b.tripId }).data.trip.name, 'Chuyến 11/12');
  assert.equal(get('trips.get', { tripId: c.tripId }).data.trip.name, 'Chuyến 11/12');
  assert.equal(post('trips.save', { ...BASE, name: 'x'.repeat(80), stops: [S('a', 11, 10)] }).ok, true);
  assert.equal(post('trips.save', { ...BASE, name: 'x'.repeat(81), stops: [S('a', 11, 10)] }).error, 'bad_request');
  assert.equal(post('trips.save', { ...BASE, name: 5, stops: [S('a', 11, 10)] }).error, 'bad_request');
  assert.equal(post('trips.save', { ...BASE, stops: [] }).error, 'bad_request');
  assert.equal(post('trips.save', { ...BASE, endAt: BASE.startAt, stops: [S('a', 11, 10)] }).error, 'bad_request');
  // Saving never touches the active trip.
  assert.equal(get('trips.getActive').data.trip.tripId, 'old-active');
});

test('trips.save updates a planned trip: replaces only its stops, keeps createdAt', () => {
  const { get, post, stops } = setup();
  const { tripId } = post('trips.save', { ...BASE, name: 'A', stops: [S('a', 11, 10), S('b', 11, 12)] }).data;
  const other = post('trips.save', { ...BASE, name: 'B', stops: [S('x', 11, 10)] }).data.tripId;
  const created = get('trips.get', { tripId }).data.trip.createdAt;
  const r = post('trips.save', { tripId, ...BASE, endAt: iso(13, 15), name: 'A2', stops: [S('c', 12, 9), S('d', 12, 11), S('e', 13, 9)] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const got = get('trips.get', { tripId }).data;
  assert.equal(got.trip.name, 'A2');
  assert.equal(got.trip.endAt, iso(13, 15));
  assert.equal(got.trip.createdAt, created);
  assert.deepEqual(got.stops.map((s) => [s.seq, s.placeId]), [[1, 'c'], [2, 'd'], [3, 'e']]);
  assert.deepEqual(get('trips.get', { tripId: other }).data.stops.map((s) => s.placeId), ['x']);
  // Old trips' stop rows are untouched.
  assert.deepEqual(stops.data.slice(1, 4).map((row) => row[0]), ['old-done', 'old-active', 'old-active']);
});

test('trips.save on a non-planned trip -> not_editable; unknown or deleted -> not_found', () => {
  const { post } = setup();
  assert.equal(post('trips.save', { tripId: 'old-done', ...BASE, stops: [S('a', 11, 10)] }).error, 'not_editable');
  assert.equal(post('trips.save', { tripId: 'old-active', ...BASE, stops: [S('a', 11, 10)] }).error, 'not_editable');
  assert.equal(post('trips.save', { tripId: 'nope', ...BASE, stops: [S('a', 11, 10)] }).error, 'not_found');
  const { tripId } = post('trips.save', { ...BASE, stops: [S('a', 11, 10)] }).data;
  post('trips.delete', { tripId });
  assert.equal(post('trips.save', { tripId, ...BASE, stops: [S('a', 11, 10)] }).error, 'not_found');
});

test('trips.list hides deleted trips, newest first, with names and stop counts', () => {
  const { get, post } = setup();
  const a = post('trips.save', { ...BASE, name: 'A', stops: [S('a', 11, 10), S('b', 11, 12)] }).data.tripId;
  const b = post('trips.save', { ...BASE, name: 'B', stops: [S('c', 11, 10)] }).data.tripId;
  post('trips.delete', { tripId: b });
  const list = get('trips.list').data;
  assert.deepEqual(list.map((t) => t.tripId), [a, 'old-active', 'old-done']);
  assert.deepEqual(list[0], { tripId: a, name: 'A', startAt: BASE.startAt, endAt: BASE.endAt, status: 'planned', stopCount: 2, updatedAt: list[0].updatedAt });
  assert.equal(list[1].name, 'Chuyến 05/12');
  assert.equal(list[1].stopCount, 2);
});

test('trips.get: any status but deleted; deleted or unknown -> not_found', () => {
  const { get, post } = setup();
  assert.deepEqual(get('trips.get', { tripId: 'old-done' }).data.stops.map((s) => s.cost), [50000]);
  assert.equal(get('trips.get', { tripId: 'nope' }).error, 'not_found');
  assert.equal(get('trips.get', {}).error, 'bad_request');
  post('trips.delete', { tripId: 'old-done' });
  assert.equal(get('trips.get', { tripId: 'old-done' }).error, 'not_found');
});

test('trips.activate: planned -> active, the old active trip is abandoned', () => {
  const { get, post } = setup();
  const { tripId } = post('trips.save', { ...BASE, name: 'A', stops: [S('a', 11, 10)] }).data;
  const r = post('trips.activate', { tripId });
  assert.equal(r.ok, true, JSON.stringify(r));
  const active = get('trips.getActive').data;
  assert.equal(active.trip.tripId, tripId);
  assert.equal(active.trip.name, 'A');
  assert.deepEqual(active.stops.map((s) => s.placeId), ['a']);
  const status = Object.fromEntries(get('trips.list').data.map((t) => [t.tripId, t.status]));
  assert.deepEqual(status, { [tripId]: 'active', 'old-active': 'abandoned', 'old-done': 'done' });
  assert.equal(post('trips.activate', { tripId: 'old-done' }).error, 'not_editable');
  assert.equal(post('trips.activate', { tripId: 'nope' }).error, 'not_found');
});

test('trips.delete hides planned/done/abandoned trips; an active trip -> active_trip', () => {
  const { get, post } = setup();
  assert.equal(post('trips.delete', { tripId: 'old-active' }).error, 'active_trip');
  assert.equal(post('trips.delete', { tripId: 'old-done' }).ok, true);
  assert.equal(post('trips.delete', { tripId: 'old-done' }).error, 'not_found');
  assert.equal(post('trips.delete', { tripId: 'nope' }).error, 'not_found');
  assert.equal(post('trips.delete', {}).error, 'bad_request');
  assert.deepEqual(get('trips.list').data.map((t) => t.tripId), ['old-active']);
});

test('trips.create still starts a trip at once and accepts an optional name', () => {
  const { get, post } = setup();
  const { tripId } = post('trips.create', { ...BASE, name: ' Đi ngay ', stops: [S('a', 11, 10)] }).data;
  const active = get('trips.getActive').data.trip;
  assert.equal(active.tripId, tripId);
  assert.equal(active.status, 'active');
  assert.equal(active.name, 'Đi ngay');
  assert.equal(post('trips.create', { ...BASE, name: 'x'.repeat(81), stops: [S('a', 11, 10)] }).error, 'bad_request');
});

// Review fixes (6628065).
test('trips.save rejects more than 60 stops and a rest schedule over 40k characters', () => {
  const { post } = setup();
  const many = Array.from({ length: 61 }, (_, i) => S(`p${i}`, 11, 10));
  assert.equal(post('trips.save', { ...BASE, stops: many }).error, 'bad_request');
  assert.equal(post('trips.save', { ...BASE, stops: many.slice(0, 60) }).ok, true);
  assert.equal(post('trips.save', { ...BASE, rest: { v: 3, pad: 'x'.repeat(40000) }, stops: [S('a', 11, 10)] }).error, 'bad_request');
  assert.equal(post('trips.create', { ...BASE, stops: many }).error, 'bad_request');
});

test('trips.save update writes the Trips row before touching the stops', () => {
  const { post, trips, stops } = setup();
  const { tripId } = post('trips.save', { ...BASE, name: 'A', stops: [S('a', 11, 10)] }).data;
  stops.deleteRows = () => { throw new Error('boom'); };
  const r = post('trips.save', { ...BASE, tripId, name: 'B', stops: [S('b', 11, 10)] });
  assert.equal(r.ok, false);
  assert.equal(trips.data.find((row) => row[0] === tripId)[7], 'B');
});

test('stop rows are deleted as contiguous ranges, bottom-up', () => {
  const trips = fakeSheet('Trips', [[...OLD_TRIPS_HEADERS, 'name'], ['p', '2026-12-08T08:00:00+07:00', iso(11, 9), iso(12, 20), '', 'planned', 'x', 'P']]);
  const stops = fakeSheet('TripStops', [
    [...STOPS_HEADERS],
    ['p', '1', 'a', iso(11, 10), iso(11, 11), '', '', '', 'plan'],
    ['p', '2', 'b', iso(11, 12), iso(11, 13), '', '', '', 'plan'],
    ['other', '1', 'x', iso(11, 10), iso(11, 11), '', '', '', 'plan'],
    ['p', '3', 'c', iso(11, 14), iso(11, 15), '', '', '', 'plan'],
    ['p', '4', 'd', iso(11, 16), iso(11, 17), '', '', '', 'plan'],
  ]);
  const { post } = loadBackend({ Trips: trips, TripStops: stops });
  assert.equal(post('trips.save', { ...BASE, tripId: 'p', stops: [S('z', 11, 10)] }).ok, true);
  assert.deepEqual(stops.deletes, [[5, 2], [2, 2]]);
  assert.deepEqual(stops.data.slice(1).filter((r) => r.length).map((r) => [r[0], r[2]]), [['other', 'x'], ['p', 'z']]);
});

test('replacing every data row of a full sheet does not delete all non-frozen rows', () => {
  const mk = (status) => {
    const trips = fakeSheet('Trips', [[...OLD_TRIPS_HEADERS, 'name'], ['t', '2026-12-08T08:00:00+07:00', iso(11, 9), iso(12, 20), '', status, 'x', 'T']]);
    const data = [[...STOPS_HEADERS], ['t', '1', 'a', iso(11, 10), iso(11, 11), '', '', '', 'plan'], ['t', '2', 'b', iso(11, 12), iso(11, 13), '', '', '', 'plan']];
    const stops = fakeSheet('TripStops', data, { maxRows: data.length });
    return { stops, ...loadBackend({ Trips: trips, TripStops: stops }) };
  };
  const a = mk('planned');
  const r1 = a.post('trips.save', { ...BASE, tripId: 't', stops: [S('z', 11, 10)] });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.deepEqual(a.get('trips.get', { tripId: 't' }).data.stops.map((s) => s.placeId), ['z']);
  const b = mk('active');
  const r2 = b.post('trips.replaceRemainingStops', { tripId: 't', afterSeq: 0, stops: [{ placeId: 'y', plannedArrive: iso(11, 10), plannedLeave: iso(11, 11) }] });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(b.get('trips.getActive').data.stops.map((s) => [s.seq, s.placeId]), [[1, 'y']]);
});

test('formula-like names are stored with a leading apostrophe and read back unchanged', () => {
  const { get, post, trips } = setup();
  const name = '=IMPORTXML("http://x","//a")';
  const { tripId } = post('trips.save', { ...BASE, name, stops: [S('a', 11, 10)] }).data;
  const row = trips.data.find((r) => r[0] === tripId);
  assert.equal(row[7], `'${name}`);
  assert.equal(get('trips.get', { tripId }).data.trip.name, name);
  assert.equal(get('trips.list').data.find((t) => t.tripId === tripId).name, name);
  for (const n of ['+1', '-x', '@me']) {
    post('trips.save', { ...BASE, tripId, name: n, stops: [S('a', 11, 10)] });
    assert.equal(trips.data.find((r) => r[0] === tripId)[7], `'${n}`);
    assert.equal(get('trips.get', { tripId }).data.trip.name, n);
  }
  // Dates and ordinary text are written as is.
  assert.equal(row[2], BASE.startAt);
});
