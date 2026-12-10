import test from 'node:test';
import assert from 'node:assert/strict';
import { statusLabel, cardActions, defaultTripName, savePlanAsItinerary, tripDateRange } from '../../trip/js/ui/itineraries.js';
import { setupFromTrip, toPlanInput } from '../../trip/js/ui/setup-view.js';

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m);

test('status labels of the list view', () => {
  assert.equal(statusLabel('planned'), 'Đã lưu');
  assert.equal(statusLabel('active'), 'Đang đi');
  assert.equal(statusLabel('done'), 'Đã xong');
  assert.equal(statusLabel('abandoned'), 'Đã bỏ');
  assert.equal(statusLabel('weird'), 'weird');
});

test('card actions per status: planned can be edited/started/deleted; done/abandoned only deleted', () => {
  assert.deepEqual(cardActions('planned'), ['view', 'edit', 'start', 'delete']);
  assert.deepEqual(cardActions('active'), ['view']);
  assert.deepEqual(cardActions('done'), ['view', 'delete']);
  assert.deepEqual(cardActions('abandoned'), ['view', 'delete']);
});

test('default name and date range text', () => {
  assert.equal(defaultTripName(at(9, 10)), 'Chuyến 09/12');
  assert.equal(defaultTripName('2026-12-11T09:30:00+07:00'), 'Chuyến 11/12');
  assert.equal(tripDateRange({ startAt: '2026-12-11T09:30:00+07:00', endAt: '2026-12-12T15:00:00+07:00' }), 'T6 11/12 09:30 → T7 12/12 15:00');
});

const PLAN = { days: [{ index: 0, stops: [{ placeId: 'a', arriveAt: at(11, 10), leaveAt: at(11, 11) }] }, { index: 1, stops: [{ placeId: 'b', arriveAt: at(12, 9), leaveAt: at(12, 10) }] }] };
const INPUT = { startAt: at(11, 9, 30), endAt: at(12, 15), rest: { v: 3, checkOut: '12:00', breaks: [] } };

test('"Lưu lịch trình" asks a name (default "Chuyến dd/mm") and saves the plan with it', async () => {
  const saved = [];
  const trips = { save: async (input) => (saved.push(input), { tripId: 't9' }) };
  let asked = null;
  const out = await savePlanAsItinerary({ trips, plan: PLAN, input: INPUT, askName: (def) => ((asked = def), '  HP cuối tuần ') });
  assert.equal(asked, 'Chuyến 11/12');
  assert.deepEqual(out, { tripId: 't9' });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'HP cuối tuần');
  assert.deepEqual(saved[0].stops.map((s) => s.placeId), ['a', 'b']);
  assert.deepEqual([saved[0].startAt, saved[0].endAt, saved[0].rest], [INPUT.startAt, INPUT.endAt, INPUT.rest]);
  // Cancelled prompt: nothing saved; empty name: the default.
  assert.equal(await savePlanAsItinerary({ trips, plan: PLAN, input: INPUT, askName: () => null }), null);
  assert.equal(saved.length, 1);
  await savePlanAsItinerary({ trips, plan: PLAN, input: INPUT, askName: () => '   ' });
  assert.equal(saved[1].name, 'Chuyến 11/12');
});

test('setupFromTrip turns a saved trip back into the setup form (round trip through toPlanInput)', () => {
  const rest = { v: 3, checkOut: '11:00', breaks: [
    { kind: 'lunch', date: '2026-12-11', on: false, start: '14:00', end: '17:00' },
    { kind: 'night', date: '2026-12-11', on: true, start: '00:30', end: '09:00' },
  ], mustVisit: ['p1'] };
  const setup = setupFromTrip({ startAt: '2026-12-11T09:30:00+07:00', endAt: '2026-12-12T15:00:00+07:00', restWindows: rest });
  assert.equal(setup.startAt, '2026-12-11T09:30');
  assert.equal(setup.endAt, '2026-12-12T15:00');
  assert.deepEqual(toPlanInput(setup).rest, rest);
  // v2 / missing rest still give a usable setup.
  const old = setupFromTrip({ startAt: '2026-12-11T09:30:00+07:00', endAt: '2026-12-12T15:00:00+07:00', restWindows: { v: 2, checkIn: '13:00', checkOut: '11:30', wake: '09:00' } });
  assert.equal(old.checkOut, '11:30');
  assert.deepEqual(toPlanInput(old).rest.breaks.map((b) => `${b.kind}:${b.start}-${b.end}`), ['lunch:13:00-17:00', 'night:23:00-09:00']);
  assert.deepEqual(setupFromTrip({ startAt: '2026-12-11T09:30:00+07:00', endAt: '2026-12-11T20:00:00+07:00', restWindows: null }).mustVisit, []);
});

test('tripAsPlan: stored stops grouped by trip day with markers, must-visit flagged', async () => {
  const { tripAsPlan } = await import('../../trip/js/ui/itineraries.js');
  const rest = { v: 3, checkOut: '12:00', breaks: [{ kind: 'lunch', date: '2026-12-11', on: true, start: '14:00', end: '17:00' }, { kind: 'night', date: '2026-12-11', on: true, start: '23:00', end: '08:00' }], mustVisit: ['b'] };
  const trip = { startAt: '2026-12-11T09:30:00+07:00', endAt: '2026-12-12T15:00:00+07:00', restWindows: rest };
  const row = (seq, placeId, a, l) => ({ seq, placeId, plannedArrive: a, plannedLeave: l });
  const plan = tripAsPlan(trip, [row(2, 'b', '2026-12-12T09:00:00+07:00', '2026-12-12T10:00:00+07:00'), row(1, 'a', '2026-12-11T10:00:00+07:00', '2026-12-11T11:00:00+07:00')]);
  assert.deepEqual(plan.days.map((d) => [d.index, d.stops.map((s) => s.placeId)]), [[0, ['a']], [1, ['b']]]);
  assert.deepEqual(plan.days[1].stops[0].arriveAt, new Date(2026, 11, 12, 9));
  assert.equal(plan.days[1].stops[0].mustVisit, true);
  assert.deepEqual(plan.days[0].stops[0].warnings, []);
  // With places, consecutive stops of one day get their travel minutes (the first of a day gets none).
  const two = tripAsPlan(trip, [row(1, 'a', '2026-12-11T10:00:00+07:00', '2026-12-11T11:00:00+07:00'), row(2, 'c', '2026-12-11T12:00:00+07:00', '2026-12-11T13:00:00+07:00')],
    new Map([['a', { id: 'a', lat: 20.86, lng: 106.68 }], ['c', { id: 'c', lat: 20.85, lng: 106.69 }]]));
  assert.equal(two.days[0].stops[0].travelMin, 0);
  assert.ok(two.days[0].stops[1].travelMin > 0);
  assert.deepEqual(plan.markers.map((m) => m.kind), ['arrive', 'nap', 'nap_end', 'night', 'wake', 'checkout', 'leave']);
});

test('editor save state: Lưu is off with the setup error while the setup is invalid', async () => {
  const { editSaveState } = await import('../../trip/js/ui/itineraries.js');
  const ok = { startAt: '2026-12-11T09:30', endAt: '2026-12-12T15:00', checkOut: '12:00', breakEdits: {}, mustVisit: [], seed: 1 };
  assert.deepEqual(editSaveState(ok), { canSave: true, error: null });
  const bad = editSaveState({ ...ok, endAt: '2026-12-11T08:00' });
  assert.equal(bad.canSave, false);
  assert.equal(typeof bad.error, 'string');
  assert.equal(editSaveState({ ...ok, startAt: '' }).canSave, false);
});
