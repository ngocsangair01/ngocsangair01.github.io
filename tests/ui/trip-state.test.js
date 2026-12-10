import test from 'node:test';
import assert from 'node:assert/strict';
import {
  currentStop,
  lastDoneStop,
  visitedIdsOf,
  usedKeysToday,
  parseCostK,
  restOf,
  lastMealAt,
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

test('usedKeysToday uses the v2 wake-up time as the day boundary', () => {
  const byId = new Map([['a', { id: 'a', diversityKey: 'Bánh mì' }], ['b', { id: 'b', diversityKey: 'Bún' }]]);
  const rest = { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '09:00' };
  const stops = [
    stop(1, 'a', { actualDoneAt: '2026-12-09T00:30:00+07:00' }), // late snack -> previous trip day
    stop(2, 'b', { actualDoneAt: '2026-12-09T09:30:00+07:00' }),
  ];
  assert.deepEqual(usedKeysToday(stops, byId, rest, at('2026-12-09T10:00:00+07:00')), ['Bún']);
  assert.deepEqual(usedKeysToday(stops, byId, rest, at('2026-12-09T08:00:00+07:00')), ['Bánh mì']);
});

test('lastMealAt: end of the last done stop whose place is primarily a meal', () => {
  const byId = new Map([
    ['bun', { id: 'bun', kinds: ['meal'] }],
    ['tra', { id: 'tra', kinds: ['drink'] }],
    ['mi', { id: 'mi', kinds: ['breakfast', 'snack'] }],
    ['old', { id: 'old', category: 'Nem' }], // mapped before v2: kinds inferred from the category
  ]);
  const stops = [
    stop(1, 'mi', { actualDoneAt: '2026-12-09T08:30:00+07:00' }),
    stop(2, 'bun', { actualDoneAt: '2026-12-09T12:00:00+07:00' }),
    stop(3, 'tra', { actualDoneAt: '2026-12-09T13:30:00+07:00' }),
    stop(4, 'bun2'),
  ];
  assert.deepEqual(lastMealAt(stops, byId), at('2026-12-09T12:00:00+07:00'));
  assert.deepEqual(lastMealAt(stops.slice(0, 1), byId), at('2026-12-09T08:30:00+07:00'));
  assert.deepEqual(lastMealAt([stop(1, 'old', { actualDoneAt: '2026-12-09T19:00:00+07:00' })], byId), at('2026-12-09T19:00:00+07:00'));
  assert.equal(lastMealAt([stop(1, 'tra', { actualDoneAt: '2026-12-09T13:30:00+07:00' })], byId), null);
  assert.equal(lastMealAt([], byId), null);
});

test('restOf keeps a v2 hotel rest as is', () => {
  const rest = { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '08:00' };
  assert.deepEqual(restOf({ restWindows: JSON.stringify(rest) }), rest);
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

import { shiftTail, dropNotice } from '../../trip/js/ui/trip-state.js';
import { ApiError } from '../../trip/js/data/apps-script-client.js';

// No coords -> travelMinutes = NO_COORDS_TRAVEL_MIN (20).
const P = (id, stayMinutes = 60) => ({ id, diversityKey: id, lat: null, lng: null, stayMinutes });
const placesById = new Map(['a', 'b', 'c'].map((id) => [id, P(id)]));
const tail = (extraA = {}) => [
  stop(1, 'a', { plannedArrive: '2026-12-09T08:00:00+07:00', plannedLeave: '2026-12-09T09:00:00+07:00', ...extraA }),
  stop(2, 'b', { plannedArrive: '2026-12-09T09:20:00+07:00', plannedLeave: '2026-12-09T10:20:00+07:00' }),
  stop(3, 'c', { plannedArrive: '2026-12-09T10:40:00+07:00', plannedLeave: '2026-12-09T11:40:00+07:00' }),
];
const times = (stops) => stops.map((s) => [s.seq, s.plannedArrive.slice(11, 16), s.plannedLeave.slice(11, 16)]);

test('shiftTail: nothing done and nothing started -> unchanged', () => {
  const stops = tail();
  assert.deepEqual(shiftTail(stops, placesById, {}), stops);
});

test('shiftTail: a late finish pushes every remaining stop by travel + stay', () => {
  const stops = tail({ actualStartedAt: '2026-12-09T08:30:00+07:00', actualDoneAt: '2026-12-09T10:00:00+07:00' });
  assert.deepEqual(times(shiftTail(stops, placesById, {})), [[1, '08:00', '09:00'], [2, '10:20', '11:20'], [3, '11:40', '12:40']]);
});

test('shiftTail: a started current stop uses its actual start', () => {
  const stops = tail({ actualStartedAt: '2026-12-09T08:45:00+07:00' });
  assert.deepEqual(times(shiftTail(stops, placesById, {})), [[1, '08:45', '09:45'], [2, '10:05', '11:05'], [3, '11:25', '12:25']]);
});

test('shiftTail: arrival inside a rest window moves to its end; stay is cut at the next rest start', () => {
  const rest = { lunch: { start: '11:00', end: '13:00' } };
  const stops = tail({ actualDoneAt: '2026-12-09T10:00:00+07:00' });
  // b: arrive 10:20, leave cut at 11:00; c: 11:20 is inside lunch -> 13:00-14:00.
  assert.deepEqual(times(shiftTail(stops, placesById, rest)), [[1, '08:00', '09:00'], [2, '10:20', '11:00'], [3, '13:00', '14:00']]);
});

test('shiftTail does not pull a stop onto an earlier trip day than planned', () => {
  const stops = [
    stop(1, 'a', { plannedArrive: '2026-12-09T20:00:00+07:00', plannedLeave: '2026-12-09T21:00:00+07:00', actualDoneAt: '2026-12-09T20:30:00+07:00' }),
    stop(2, 'b', { plannedArrive: '2026-12-10T08:00:00+07:00', plannedLeave: '2026-12-10T09:00:00+07:00' }),
  ];
  assert.deepEqual(times(shiftTail(stops, placesById, {})), [[1, '20:00', '21:00'], [2, '08:00', '09:00']]);
});

test('dropNotice: stale_trip asks for a reload, other drops show the generic message', () => {
  assert.deepEqual(dropNotice(new ApiError('stale_trip')), { text: 'Chuyến đi đã thay đổi trên máy khác, đang tải lại', reload: true });
  assert.deepEqual(dropNotice(new ApiError('not_found')), { text: 'Một thao tác không gửi được và đã bị bỏ qua', reload: false });
  assert.deepEqual(dropNotice(undefined), { text: 'Một thao tác không gửi được và đã bị bỏ qua', reload: false });
});

test('shiftTail waits for a closed place to open (like the planner), then out of rest again', () => {
  const daily = (open, close) => ({ kind: 'weekly', days: Array.from({ length: 7 }, () => [[open, close]]) });
  const byId = new Map([['a', P('a')], ['b', { ...P('b'), hours: daily(14 * 60, 27 * 60) }]]);
  const rest = { night: { start: '23:00', end: '07:00' } };
  const stops = [
    stop(1, 'a', { plannedArrive: '2026-12-09T22:00:00+07:00', plannedLeave: '2026-12-09T23:00:00+07:00', actualDoneAt: '2026-12-09T23:29:00+07:00' }),
    stop(2, 'b', { plannedArrive: '2026-12-10T14:00:00+07:00', plannedLeave: '2026-12-10T15:00:00+07:00' }),
  ];
  // 23:49 is in the night rest -> 07:00 on 12-10, closed until 14:00.
  const out = shiftTail(stops, byId, rest);
  assert.equal(out[1].plannedArrive, '2026-12-10T14:00:00+07:00');
  assert.equal(out[1].plannedLeave, '2026-12-10T15:00:00+07:00');
});

test('R20. shiftTail treats an unknown-hours place as closed outside 07:00-22:00', () => {
  const byId = new Map([['a', P('a')], ['b', { ...P('b'), hours: { kind: 'unknown', raw: '' } }]]);
  const stops = [
    stop(1, 'a', { plannedArrive: '2026-12-10T00:00:00+07:00', plannedLeave: '2026-12-10T01:00:00+07:00', actualDoneAt: '2026-12-10T01:00:00+07:00' }),
    stop(2, 'b', { plannedArrive: '2026-12-10T03:00:00+07:00', plannedLeave: '2026-12-10T04:00:00+07:00' }),
  ];
  // 01:20 is outside the window -> wait until 07:00.
  assert.equal(shiftTail(stops, byId, {})[1].plannedArrive, '2026-12-10T07:00:00+07:00');
  const day = [stops[0], stop(2, 'b', { plannedArrive: '2026-12-10T10:00:00+07:00', plannedLeave: '2026-12-10T11:00:00+07:00' })];
  day[0] = { ...day[0], actualDoneAt: '2026-12-10T10:00:00+07:00' };
  assert.equal(shiftTail(day, byId, {})[1].plannedArrive, '2026-12-10T10:20:00+07:00');
});

// v2 hotel rest (check-in 14:00 -> 17:00 on the arrival day and middle days), same rule as the planner.
const HOTEL = { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '08:00' };
const TRIP = { startAt: '2026-12-09T09:30:00+07:00', endAt: '2026-12-11T15:00:00+07:00' };
const hotelTail = (doneAt, day = '09') => [
  stop(1, 'a', { plannedArrive: `2026-12-${day}T12:00:00+07:00`, plannedLeave: `2026-12-${day}T13:00:00+07:00`, actualDoneAt: `2026-12-${day}T${doneAt}:00+07:00` }),
  stop(2, 'b', { plannedArrive: `2026-12-${day}T13:20:00+07:00`, plannedLeave: `2026-12-${day}T14:20:00+07:00` }),
  stop(3, 'c', { plannedArrive: `2026-12-${day}T17:00:00+07:00`, plannedLeave: `2026-12-${day}T18:00:00+07:00` }),
];

test('shiftTail v2: a stop pushed into the hotel rest starts at rest end (arrival day)', () => {
  // a done 13:50 -> b would arrive 14:10 (inside 14:00-17:00) -> 17:00-18:00; c 18:20-19:20.
  assert.deepEqual(times(shiftTail(hotelTail('13:50'), placesById, HOTEL, TRIP)), [[1, '12:00', '13:00'], [2, '17:00', '18:00'], [3, '18:20', '19:20']]);
});

test('shiftTail v2: a stop starting before the rest is cut at the rest start (like the planner)', () => {
  // a done 13:30 -> b 13:50, cut at 14:00; c 14:20 is inside the rest -> 17:00.
  assert.deepEqual(times(shiftTail(hotelTail('13:30'), placesById, HOTEL, TRIP)), [[1, '12:00', '13:00'], [2, '13:50', '14:00'], [3, '17:00', '18:00']]);
});

test('shiftTail v2: middle days rest too; the leaving day does not', () => {
  assert.deepEqual(times(shiftTail(hotelTail('13:50', '10'), placesById, HOTEL, TRIP)).map((t) => t[1]), ['12:00', '17:00', '18:20']);
  assert.deepEqual(times(shiftTail(hotelTail('13:50', '11'), placesById, HOTEL, TRIP)).map((t) => t[1]), ['12:00', '14:10', '15:30']);
});

test('shiftTail v2 without trip dates or with v1 rest keeps the old behaviour', () => {
  assert.deepEqual(times(shiftTail(hotelTail('13:50'), placesById, HOTEL)).map((t) => t[1]), ['12:00', '14:10', '15:30']);
});

// v3 rest schedule: per-night breaks; a toggled-off break is free time; the night break end starts the next day.
const V3 = {
  v: 3,
  checkOut: '12:00',
  breaks: [
    { kind: 'lunch', date: '2026-12-09', on: false, start: '14:00', end: '17:00' },
    { kind: 'night', date: '2026-12-09', on: true, start: '00:30', end: '09:00' },
    { kind: 'lunch', date: '2026-12-10', on: true, start: '13:00', end: '16:00' },
    { kind: 'night', date: '2026-12-10', on: true, start: '23:00', end: '08:00' },
  ],
};

test('shiftTail v3: an off lunch break is ignored, an on one moves the stop to its end', () => {
  assert.deepEqual(times(shiftTail(hotelTail('13:50'), placesById, V3, TRIP)).map((t) => t[1]), ['12:00', '14:10', '15:30']);
  assert.deepEqual(times(shiftTail(hotelTail('12:50', '10'), placesById, V3, TRIP)).map((t) => t[1]), ['12:00', '16:00', '17:20']);
});

test('shiftTail v3: a stop pushed past 00:30 waits for the night break end (09:00)', () => {
  const stops = [
    stop(1, 'a', { plannedArrive: '2026-12-09T23:00:00+07:00', plannedLeave: '2026-12-10T00:00:00+07:00', actualDoneAt: '2026-12-10T00:20:00+07:00' }),
    stop(2, 'b', { plannedArrive: '2026-12-10T09:00:00+07:00', plannedLeave: '2026-12-10T10:00:00+07:00' }),
  ];
  assert.deepEqual(times(shiftTail(stops, placesById, V3, TRIP))[1], [2, '09:00', '10:00']);
});

test('shiftTail with trip dates maps v1 windows to per-night breaks', () => {
  const v1 = { lunch: { start: '14:00', end: '17:00' } };
  assert.deepEqual(times(shiftTail(hotelTail('13:50'), placesById, v1, TRIP)).map((t) => t[1]), ['12:00', '17:00', '18:20']);
});
