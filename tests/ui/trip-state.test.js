import test from 'node:test';
import assert from 'node:assert/strict';
import {
  currentStop,
  lastDoneStop,
  visitedIdsOf,
  usedKeysToday,
  parseCostK,
  restOf,
  applyStart,
  applyComplete,
  applyReplace,
} from '../../trip/js/ui/trip-state.js';

const at = (iso) => new Date(iso);
const stop = (seq, placeId, extra = {}) => ({ tripId: 't1', seq, placeId, plannedArrive: '', plannedLeave: '', actualStartedAt: '', actualDoneAt: '', cost: null, source: 'plan', ...extra });

test('currentStop is the first stop by seq without actualDoneAt', () => {
  const stops = [stop(3, 'c'), stop(1, 'a', { actualDoneAt: '2026-12-09T08:00:00+07:00' }), stop(2, 'b')];
  assert.equal(currentStop(stops).seq, 2);
  assert.equal(currentStop([stop(1, 'a', { actualDoneAt: 'x' })]), null);
  assert.equal(currentStop([]), null);
});

test('lastDoneStop is the highest-seq done stop', () => {
  const stops = [stop(1, 'a', { actualDoneAt: 'x' }), stop(2, 'b', { actualDoneAt: 'y' }), stop(3, 'c')];
  assert.equal(lastDoneStop(stops).seq, 2);
  assert.equal(lastDoneStop([stop(1, 'a')]), null);
});

test('visitedIdsOf lists done places by seq with the last done place at the end', () => {
  const stops = [stop(2, 'b', { actualDoneAt: 'y' }), stop(1, 'a', { actualDoneAt: 'x' }), stop(3, 'c')];
  assert.deepEqual(visitedIdsOf(stops), ['a', 'b']);
  assert.deepEqual(visitedIdsOf([]), []);
});

test('usedKeysToday keeps only stops done in the same trip day (DAY_BOUNDARY 05:00 without night rest)', () => {
  const byId = new Map([
    ['a', { id: 'a', diversityKey: 'Bánh mì' }],
    ['b', { id: 'b', diversityKey: 'Bún' }],
    ['c', { id: 'c', diversityKey: 'Trà' }],
  ]);
  const stops = [
    stop(1, 'a', { actualDoneAt: '2026-12-09T03:00:00+07:00' }), // belongs to trip day 12-08
    stop(2, 'b', { actualDoneAt: '2026-12-09T09:00:00+07:00' }),
    stop(3, 'c', { actualDoneAt: '2026-12-09T11:00:00+07:00' }),
    stop(4, 'a'),
  ];
  assert.deepEqual(usedKeysToday(stops, byId, {}, at('2026-12-09T12:00:00+07:00')), ['Bún', 'Trà']);
  assert.deepEqual(usedKeysToday(stops, byId, {}, at('2026-12-09T04:00:00+07:00')), ['Bánh mì']);
});

test('usedKeysToday uses the night rest end as the day boundary', () => {
  const byId = new Map([['a', { id: 'a', diversityKey: 'Bánh mì' }], ['b', { id: 'b', diversityKey: 'Bún' }]]);
  const rest = { night: { start: '23:00', end: '08:00' } };
  const stops = [
    stop(1, 'a', { actualDoneAt: '2026-12-09T06:00:00+07:00' }), // before 08:00 -> previous trip day
    stop(2, 'b', { actualDoneAt: '2026-12-09T09:00:00+07:00' }),
  ];
  assert.deepEqual(usedKeysToday(stops, byId, rest, at('2026-12-09T10:00:00+07:00')), ['Bún']);
});

test('usedKeysToday counts repeated categories and skips unknown places', () => {
  const byId = new Map([['a', { id: 'a', diversityKey: 'Bún' }], ['b', { id: 'b', diversityKey: 'Bún' }]]);
  const stops = [
    stop(1, 'a', { actualDoneAt: '2026-12-09T09:00:00+07:00' }),
    stop(2, 'b', { actualDoneAt: '2026-12-09T10:00:00+07:00' }),
    stop(3, 'gone', { actualDoneAt: '2026-12-09T11:00:00+07:00' }),
  ];
  assert.deepEqual(usedKeysToday(stops, byId, {}, at('2026-12-09T12:00:00+07:00')), ['Bún', 'Bún']);
});

test('parseCostK: thousands to VND, empty skips, everything else is invalid', () => {
  assert.deepEqual(parseCostK('120'), { ok: true, cost: 120000 });
  assert.deepEqual(parseCostK(' 45 '), { ok: true, cost: 45000 });
  assert.deepEqual(parseCostK('0'), { ok: true, cost: 0 });
  assert.deepEqual(parseCostK(''), { ok: true, cost: null });
  assert.deepEqual(parseCostK('   '), { ok: true, cost: null });
  for (const bad of ['-5', '1.5', '1,5', 'abc', '12k', '1e3', '99999999999999999999']) {
    assert.deepEqual(parseCostK(bad), { ok: false }, bad);
  }
});

test('restOf accepts an object, a JSON string or nothing', () => {
  const lunch = { start: '12:00', end: '14:00' };
  assert.deepEqual(restOf({ restWindows: { lunch } }), { lunch });
  assert.deepEqual(restOf({ restWindows: JSON.stringify({ lunch }) }), { lunch });
  assert.deepEqual(restOf({ restWindows: null }), {});
  assert.deepEqual(restOf({ restWindows: 'not json' }), {});
  assert.deepEqual(restOf(null), {});
});

const state = () => ({
  trip: { tripId: 't1', endAt: '2026-12-09T22:00:00+07:00' },
  stops: [stop(1, 'a'), stop(2, 'b'), stop(3, 'c')],
  lastCostByPlace: { z: 5000 },
});

test('applyStart sets actualStartedAt without mutating the input', () => {
  const before = state();
  const after = applyStart(before, 1, at('2026-12-09T08:00:00+07:00'));
  assert.equal(after.stops[0].actualStartedAt, '2026-12-09T08:00:00+07:00');
  assert.equal(before.stops[0].actualStartedAt, '');
});

test('applyComplete sets actualDoneAt and cost and updates lastCostByPlace', () => {
  const before = state();
  const after = applyComplete(before, 1, at('2026-12-09T09:00:00+07:00'), 120000);
  assert.equal(after.stops[0].actualDoneAt, '2026-12-09T09:00:00+07:00');
  assert.equal(after.stops[0].cost, 120000);
  assert.deepEqual(after.lastCostByPlace, { z: 5000, a: 120000 });
  assert.equal(before.stops[0].actualDoneAt, '');
  assert.deepEqual(before.lastCostByPlace, { z: 5000 });
});

test('applyComplete with a skipped cost keeps lastCostByPlace', () => {
  const after = applyComplete(state(), 1, at('2026-12-09T09:00:00+07:00'), null);
  assert.equal(after.stops[0].cost, null);
  assert.deepEqual(after.lastCostByPlace, { z: 5000 });
});

test('applyReplace keeps stops up to afterSeq and appends the new ones, first as user_override', () => {
  const done = applyComplete(state(), 1, at('2026-12-09T09:00:00+07:00'), null);
  const after = applyReplace(done, 1, [
    { placeId: 'x', arriveAt: at('2026-12-09T09:10:00+07:00'), leaveAt: at('2026-12-09T10:10:00+07:00') },
    { placeId: 'y', arriveAt: at('2026-12-09T10:30:00+07:00'), leaveAt: at('2026-12-09T11:30:00+07:00') },
  ]);
  assert.deepEqual(after.stops.map((s) => [s.seq, s.placeId, s.source]), [[1, 'a', 'plan'], [2, 'x', 'user_override'], [3, 'y', 'plan']]);
  assert.equal(after.stops[1].plannedArrive, '2026-12-09T09:10:00+07:00');
  assert.equal(after.stops[1].actualDoneAt, '');
  assert.equal(after.stops[1].tripId, 't1');
  assert.equal(currentStop(after.stops).placeId, 'x');
});
