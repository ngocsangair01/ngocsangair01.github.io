import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEditor } from '../../trip/js/domain/itinerary-editor.js';
import { travelMinutes } from '../../trip/js/domain/geo.js';
import { PLACES, byId } from '../fixtures/places.js';

// 2026-12-11 (Fri) 09:30 → 2026-12-12 15:00, default rest schedule: lunch break 14:00–17:00 on the 11th,
// night 23:00–08:00. Day 1 (12th) starts at 08:00.
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m);
const REST = {
  v: 3,
  checkOut: '12:00',
  breaks: [
    { kind: 'lunch', date: '2026-12-11', on: true, start: '14:00', end: '17:00' },
    { kind: 'night', date: '2026-12-11', on: true, start: '23:00', end: '08:00' },
  ],
};
const TRIP = { name: 'HP', startAt: at(11, 9, 30), endAt: at(12, 15), rest: REST };
const s = (placeId, d, h, m = 0) => ({ placeId, arriveAt: at(d, h, m), leaveAt: at(d, h, m + 30) });
const STOPS = [s('f-10', 11, 9, 30), s('f-09', 11, 11), s('f-07', 11, 12, 30), s('f-11', 11, 18), s('f-04', 12, 8), s('f-01', 12, 10)];
const make = (stops = STOPS, trip = TRIP) => createEditor({ places: PLACES, ...trip, stops });
const hhmm = (d) => d.toTimeString().slice(0, 5);
const ids = (ed) => ed.view().days.map((d) => d.stops.map((x) => x.placeId));
const travel = (a, b) => travelMinutes({ lat: byId(a).lat, lng: byId(a).lng }, { lat: byId(b).lat, lng: byId(b).lng }).minutes;

test('loads stops into trip days; times follow the saved ones (stay from the sheet)', () => {
  const ed = make();
  const { days } = ed.view();
  assert.deepEqual(days.map((d) => d.index), [0, 1]);
  assert.deepEqual(ids(ed), [['f-10', 'f-09', 'f-07', 'f-11'], ['f-04', 'f-01']]);
  const d0 = days[0].stops;
  assert.equal(hhmm(d0[0].arriveAt), '09:30');
  assert.equal(hhmm(d0[0].leaveAt), '10:15'); // bún cá: Ở lại 45
  assert.equal(hhmm(d0[1].arriveAt), '11:00');
  assert.equal(ed.isDirty(), false);
});

test('a user-set arrival is kept as an anchor; later stops are pushed, never overlapping', () => {
  const ed = make();
  const key = ed.view().days[0].stops[1].key; // nem cua bể 11:00
  ed.setArrive(key, '12:15');
  const d0 = ed.view().days[0].stops;
  assert.equal(hhmm(d0[1].arriveAt), '12:15');
  assert.equal(d0[1].anchored, true);
  // cà phê trứng (planned 12:30) now starts after nem (12:15 + 60) + travel.
  const minStart = new Date(d0[1].leaveAt.getTime() + travel('f-09', 'f-07') * 60000);
  assert.equal(d0[2].arriveAt.getTime(), minStart.getTime());
  // Clearing the time removes the anchor; the stop goes back to its saved time.
  ed.setArrive(key, '');
  assert.equal(hhmm(ed.view().days[0].stops[1].arriveAt), '11:00');
  assert.equal(ed.view().days[0].stops[1].anchored, false);
});

test('warnings: closed on arrival, inside a break, after Giờ về (not blocking)', () => {
  const ed = make();
  const [d0, d1] = ed.view().days;
  ed.setArrive(d0.stops[1].key, '15:00'); // nem: closed 14:00–17:00 and inside the lunch break
  ed.setArrive(d1.stops[1].key, '14:50'); // bánh mì que: 30 min stay leaves 15:20 > 15:00
  const v = ed.view();
  assert.deepEqual(v.days[0].stops[1].warnings, ['closed', 'in_break']);
  assert.deepEqual(v.days[1].stops[1].warnings, ['after_end']);
  assert.deepEqual(v.days[0].stops[0].warnings, []);
  assert.equal(v.warningCount, 3 + v.days[0].stops.slice(2).reduce((n, x) => n + x.warnings.length, 0));
});

test('move up / down inside a day and across days', () => {
  const ed = make();
  const key = (d, i) => ed.view().days[d].stops[i].key;
  const k = key(0, 2); // cà phê trứng
  ed.moveUp(k);
  assert.deepEqual(ids(ed)[0], ['f-10', 'f-07', 'f-09', 'f-11']);
  // Swapped stops keep the time slots: the moved one takes the earlier saved time.
  assert.equal(hhmm(ed.view().days[0].stops[1].arriveAt), '11:00');
  ed.moveDown(k);
  assert.deepEqual(ids(ed)[0], ['f-10', 'f-09', 'f-07', 'f-11']);
  // Last of day 0 -> first of day 1; first of day 1 -> last of day 0.
  ed.moveDown(key(0, 3));
  assert.deepEqual(ids(ed), [['f-10', 'f-09', 'f-07'], ['f-11', 'f-04', 'f-01']]);
  assert.equal(hhmm(ed.view().days[1].stops[0].arriveAt), '08:00'); // flows from the day start
  ed.moveUp(key(1, 0));
  assert.deepEqual(ids(ed), [['f-10', 'f-09', 'f-07', 'f-11'], ['f-04', 'f-01']]);
  // No-ops at the very ends.
  ed.moveUp(key(0, 0));
  ed.moveDown(key(1, 1));
  assert.deepEqual(ids(ed), [['f-10', 'f-09', 'f-07', 'f-11'], ['f-04', 'f-01']]);
});

test('add a place to a day (after its last stop) and remove stops', () => {
  const ed = make();
  ed.add(1, 'f-08');
  const d1 = ed.view().days[1].stops;
  assert.deepEqual(d1.map((x) => x.placeId), ['f-04', 'f-01', 'f-08']);
  assert.equal(d1[2].arriveAt.getTime(), d1[1].leaveAt.getTime() + travel('f-01', 'f-08') * 60000);
  ed.remove(d1[0].key);
  assert.deepEqual(ids(ed)[1], ['f-01', 'f-08']);
  assert.throws(() => ed.add(1, 'nope'), RangeError);
  assert.throws(() => ed.add(5, 'f-01'), RangeError);
});

test('dirty state: any edit makes it dirty; undoing it or marking saved clears it', () => {
  const ed = make();
  assert.equal(ed.isDirty(), false);
  ed.setName('HP mới');
  assert.equal(ed.isDirty(), true);
  ed.setName('HP');
  assert.equal(ed.isDirty(), false);
  const k = ed.view().days[0].stops[0].key;
  ed.moveDown(k);
  assert.equal(ed.isDirty(), true);
  ed.markSaved();
  assert.equal(ed.isDirty(), false);
});

test('changing the trip setup re-flows stops into the new days', () => {
  const ed = make();
  ed.setTrip({ startAt: at(11, 9, 30), endAt: at(11, 22), rest: {} });
  const { days } = ed.view();
  assert.equal(days.length, 1);
  assert.deepEqual(days[0].stops.map((x) => x.placeId), ['f-10', 'f-09', 'f-07', 'f-11', 'f-04', 'f-01']);
  assert.equal(ed.isDirty(), true);
});

test('regenerate replaces every stop with the chosen plan', () => {
  const ed = make();
  ed.setArrive(ed.view().days[0].stops[0].key, '10:00');
  const plan = { days: [{ index: 0, stops: [s('f-07', 11, 10)] }, { index: 1, stops: [s('f-01', 12, 8, 30), s('f-09', 12, 11)] }] };
  ed.replaceStops(plan.days.flatMap((d) => d.stops));
  assert.deepEqual(ids(ed), [['f-07'], ['f-01', 'f-09']]);
  assert.equal(hhmm(ed.view().days[1].stops[0].arriveAt), '08:30');
  assert.ok(ed.view().days.flatMap((d) => d.stops).every((x) => !x.anchored));
});

test('toSaveInput gives the trip and stops in order', () => {
  const ed = make();
  const out = ed.toSaveInput();
  assert.equal(out.name, 'HP');
  assert.deepEqual(out.startAt, TRIP.startAt);
  assert.deepEqual(out.rest, REST);
  assert.deepEqual(out.stops.map((x) => x.placeId), ['f-10', 'f-09', 'f-07', 'f-11', 'f-04', 'f-01']);
  assert.ok(out.stops.every((x) => x.arriveAt instanceof Date && x.leaveAt > x.arriveAt));
});

test('a time earlier than the previous stop moves the stop to its place in the day (no overlap)', () => {
  const ed = make();
  const k = ed.view().days[0].stops[3].key; // bún tôm 18:00
  ed.setArrive(k, '10:30');
  const d0 = ed.view().days[0].stops;
  assert.deepEqual(d0.map((x) => x.placeId), ['f-10', 'f-11', 'f-09', 'f-07']);
  assert.equal(hhmm(d0[1].arriveAt), '10:30');
  for (let i = 1; i < d0.length; i++) assert.ok(d0[i].arriveAt >= d0[i - 1].leaveAt, `stop ${i} overlaps`);
});

// Review fixes (6628065).
test('a typed time that overlaps the previous stop is kept and flagged; before Giờ đến is flagged', () => {
  const ed = make();
  const [a, b] = ed.view().days[0].stops; // bún cá 09:30–10:15, nem 11:00
  ed.setArrive(b.key, '10:00');
  const d0 = ed.view().days[0].stops;
  assert.deepEqual(d0.map((x) => x.placeId).slice(0, 2), ['f-10', 'f-09']);
  assert.equal(hhmm(d0[1].arriveAt), '10:00');
  assert.ok(d0[1].warnings.includes('overlap'));
  assert.ok(!d0[0].warnings.includes('overlap'));
  ed.setArrive(a.key, '08:00'); // the trip starts 09:30
  assert.ok(ed.view().days[0].stops[0].warnings.includes('before_start'));
});

test('in_break is flagged when the stay runs into a break, not only on arrival', () => {
  const ed = make();
  const k = ed.view().days[0].stops[2].key; // cà phê trứng, Ở lại 90
  ed.setArrive(k, '13:00'); // 13:00–14:30 crosses the 14:00 lunch break
  assert.ok(ed.view().days[0].stops.find((x) => x.key === k).warnings.includes('in_break'));
});

test('a place without hours is not flagged closed (unknown hours)', () => {
  const places = [...PLACES, { id: 'nh', name: 'không giờ', category: 'Khác', lat: 20.86, lng: 106.68 }];
  const ed = createEditor({ places, ...TRIP, stops: [s('nh', 11, 10)] });
  assert.deepEqual(ed.view().days[0].stops[0].warnings, []);
});
