import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankNextStops, sameCategoryPrompt, replanTail } from '../../trip/js/domain/next-stop.js';
import { mulberry32 } from '../../trip/js/domain/rng.js';
import { PLACES, byId } from '../fixtures/places.js';

// 2026-12-11 is a Friday.
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const GROUP_ORDER = ['planned', 'must_visit', 'slot_match', 'other_open', 'other_closed', 'same_category'];
const OPEN_GROUPS = ['slot_match', 'other_open'];
const NO_REST = { lunch: null, night: null };

const rank = (lastId, over = {}) =>
  rankNextStops({
    places: PLACES,
    lastPlace: byId(lastId),
    now: at(11, 19),
    plannedNextId: null,
    visitedIds: [lastId],
    ...over,
  });

test('lists every non-closed, non-visited place', () => {
  const ids = rank('f-01').map((r) => r.place.id).sort();
  const expected = PLACES.filter((p) => p.status !== 'closed_permanently' && p.id !== 'f-01').map((p) => p.id).sort();
  assert.deepEqual(ids, expected);
  assert.ok(!ids.includes('f-13'));
});

test('excludes visited places and the last place even if missing from visitedIds', () => {
  const ids = rank('f-01', { visitedIds: ['f-02'] }).map((r) => r.place.id);
  assert.ok(!ids.includes('f-02'));
  assert.ok(!ids.includes('f-01'));
});

test('group order is planned, slot_match, other_open, other_closed, same_category; sorted by travelMin within group', () => {
  const items = rank('f-01', { plannedNextId: 'f-09' });
  assert.equal(items[0].group, 'planned');
  assert.equal(items[0].place.id, 'f-09');
  const order = items.map((r) => GROUP_ORDER.indexOf(r.group));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  for (const g of GROUP_ORDER) {
    const mins = items.filter((r) => r.group === g).map((r) => r.travelMin);
    assert.deepEqual(mins, [...mins].sort((a, b) => a - b), g);
  }
  assert.ok(items.some((r) => r.group === 'other_open'));
  assert.ok(items.some((r) => r.group === 'other_closed'));
  assert.deepEqual(items.filter((r) => r.group === 'same_category').map((r) => r.place.id), ['f-02']);
});

test('open vs closed is judged at arrival time', () => {
  const items = rank('f-01');
  const g = (id) => items.find((r) => r.place.id === id).group;
  assert.ok(OPEN_GROUPS.includes(g('f-03'))); // 14:00-03:00
  assert.equal(g('f-04'), 'other_closed'); // 06:00-12:00
  assert.ok(OPEN_GROUPS.includes(g('f-06'))); // unknown hours is not "closed"
});

test('a planned stop with the same key as the last place stays planned', () => {
  const items = rank('f-01', { plannedNextId: 'f-02' });
  assert.equal(items[0].place.id, 'f-02');
  assert.equal(items[0].group, 'planned');
});

test('a planned closed place is still first', () => {
  const items = rank('f-01', { plannedNextId: 'f-04' });
  assert.equal(items[0].place.id, 'f-04');
  assert.equal(items[0].group, 'planned');
});

test('Khác places with different names are not same-category', () => {
  const items = rank('f-06', { plannedNextId: null });
  assert.notEqual(items.find((r) => r.place.id === 'f-05').group, 'same_category');
});

test('arriveAt = now + travel; no-coords place has the no_coords warning', () => {
  const items = rank('f-01');
  for (const r of items) assert.equal(r.arriveAt.getTime(), at(11, 19).getTime() + r.travelMin * 60000);
  const mucDem = items.find((r) => r.place.id === 'f-06');
  assert.ok(mucDem.warnings.includes('no_coords'));
  assert.ok(mucDem.warnings.includes('unknown_hours'));
  assert.ok(items.find((r) => r.place.id === 'f-08').warnings.includes('unverified'));
});

test('near_close when closing within 30 minutes of arrival', () => {
  const items = rank('f-01', { now: at(11, 21) }); // f-01 itself excluded; f-09 closes 21:30
  const nem = items.find((r) => r.place.id === 'f-09');
  assert.ok(nem.warnings.includes('near_close'));
  assert.ok(!items.find((r) => r.place.id === 'f-07').warnings.includes('near_close'));
});

test('no near_close for a place that is already closed at arrival', () => {
  const items = rank('f-01', { now: at(11, 21, 30) }); // f-09 closed at 21:30, f-04 (06:00-12:00) closed
  for (const id of ['f-09', 'f-04']) {
    const item = items.find((r) => r.place.id === id);
    assert.equal(item.group, 'other_closed', id);
    assert.ok(!item.warnings.includes('near_close'), id);
  }
});

test('R20. an unknown-hours place counts as closed when arrival is outside 07:00-22:00', () => {
  const g = (now) => rank('f-01', { now }).find((r) => r.place.id === 'f-06').group;
  assert.equal(g(at(11, 23)), 'other_closed');
  assert.equal(g(at(12, 3)), 'other_closed');
  assert.ok(OPEN_GROUPS.includes(g(at(11, 10))));
});

test('sameCategoryPrompt text', () => {
  assert.equal(sameCategoryPrompt(byId('f-03')), 'Bạn vừa sử dụng Bánh đa, có muốn tiếp tục sử dụng?');
});

const replan = (over = {}) =>
  replanTail({
    places: PLACES,
    visitedIds: ['f-01'],
    usedKeysToday: ['Bánh mì'],
    chosenPlaceId: 'f-07',
    now: at(11, 15),
    endAt: at(11, 23),
    rest: NO_REST,
    rng: mulberry32(7),
    ...over,
  });

test('replanTail starts with the chosen place, arriving at or after now', () => {
  const stops = replan();
  assert.equal(stops[0].placeId, 'f-07');
  assert.ok(stops[0].arriveAt >= at(11, 15));
  assert.equal(stops[0].leaveAt.getTime() - stops[0].arriveAt.getTime(), 90 * 60000);
  assert.ok(stops.length > 1);
  const ids = stops.map((s) => s.placeId);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(!ids.includes('f-01'));
  assert.ok(stops.slice(1).every((s) => byId(s.placeId).diversityKey !== 'Nước' && byId(s.placeId).diversityKey !== 'Bánh mì'));
  for (let i = 1; i < stops.length; i++) assert.ok(stops[i].arriveAt >= stops[i - 1].leaveAt);
});

test('replanTail with chosen place leaving at/after endAt returns just the chosen stop', () => {
  const stops = replan({ endAt: at(11, 16) });
  assert.deepEqual(stops.map((s) => s.placeId), ['f-07']);
});

test('replanTail returns just the chosen stop when nothing else fits', () => {
  const stops = replan({ places: [byId('f-07')], visitedIds: [], usedKeysToday: [] });
  assert.deepEqual(stops.map((s) => s.placeId), ['f-07']);
  assert.equal(stops[0].arriveAt.getTime(), at(11, 15).getTime());
});

test('replanTail flags warnings on the chosen stop', () => {
  const stops = replan({ chosenPlaceId: 'f-06' });
  assert.ok(stops[0].warnings.includes('unknown_hours'));
  assert.ok(stops[0].warnings.includes('no_coords'));
});

// ---- v2: slot-aware suggestions (spec 2026-12-10 "Trên đường") ----
const HOTEL = { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '08:00' };
const rankV2 = (lastId, over = {}) =>
  rankNextStops({
    places: PLACES,
    lastPlace: byId(lastId),
    now: at(11, 16, 30),
    plannedNextId: null,
    visitedIds: [lastId],
    rest: HOTEL,
    tripStartAt: at(11, 9, 30),
    endAt: at(12, 15),
    lastMealAt: null,
    ...over,
  });

test('(g) places fitting the next slot come first, labelled with the slot', () => {
  const items = rankV2('f-08'); // after a drink at 16:30 the next slot is dinner (meal)
  const slot = items.filter((i) => i.group === 'slot_match');
  assert.ok(slot.length > 0);
  for (const i of slot) {
    assert.equal(i.slotLabel, 'Bữa tối');
    assert.ok(i.place.kinds.includes('meal'), i.place.id);
  }
  assert.ok(items.findIndex((i) => i.group === 'slot_match') < items.findIndex((i) => i.group === 'other_open'));
  assert.ok(slot.some((i) => i.place.id === 'f-11')); // bún tôm 15:00–00:30
  assert.ok(!slot.some((i) => i.place.id === 'f-04')); // closed at arrival
});

test('(g) during the hotel rest the next slot is the one after it', () => {
  const items = rankV2('f-08', { now: at(11, 14, 30) });
  assert.ok(items.filter((i) => i.group === 'slot_match').every((i) => i.slotLabel === 'Bữa tối'));
});

test('(g) the slot the last place just served is skipped', () => {
  const items = rankV2('f-09', { now: at(11, 12, 30), lastMealAt: at(11, 12, 30) }); // nem (meal) at lunch
  const slot = items.filter((i) => i.group === 'slot_match');
  assert.ok(slot.length > 0);
  for (const i of slot) assert.equal(i.slotLabel, 'Ăn vặt / uống chiều');
});

test('(g) meal-only places within 120 minutes of the last meal are labelled early and ranked after the rest of their group', () => {
  const items = rankV2('f-08', { lastMealAt: at(11, 15, 30) });
  const early = items.filter((i) => i.early);
  assert.ok(early.some((i) => i.place.id === 'f-11'));
  for (const i of early) assert.ok(i.place.kinds.every((k) => ['breakfast', 'meal', 'late'].includes(k)), i.place.id);
  assert.ok(!items.find((i) => i.place.id === 'f-01').early, 'bánh mì can be a snack');
  for (const group of GROUP_ORDER) {
    const flags = items.filter((i) => i.group === group).map((i) => i.early);
    assert.deepEqual(flags, [...flags].sort((a, b) => a - b), group);
  }
  const later = rankV2('f-08', { lastMealAt: at(11, 14) });
  assert.ok(!later.some((i) => i.early), '150 minutes later nothing is early');
});

test('replanTail keeps the meal gap after a chosen meal', () => {
  const stops = replan({ chosenPlaceId: 'f-09', now: at(11, 12), rest: HOTEL, endAt: at(11, 23) });
  assert.equal(stops[0].placeId, 'f-09');
  for (const s of stops.slice(1)) {
    if (['breakfast', 'meal', 'late'].includes(s.kind)) assert.ok(s.arriveAt - stops[0].leaveAt >= 120 * 60000, s.placeId);
  }
});

// Review fix 3: re-plans use the trip's real rhythm (checkout, hotel rest), `now` is only the search start.
const TRIP = { tripStartAt: at(11, 9, 30), endAt: at(12, 15), rest: HOTEL };

test('replanTail on the leaving day: lunch after checkout, nothing after lunch', () => {
  const stops = replan({ ...TRIP, visitedIds: ['f-01'], usedKeysToday: ['Bánh mì'], chosenPlaceId: 'f-07', now: at(12, 8, 50), lastMealAt: at(12, 8, 45) });
  assert.equal(stops[0].placeId, 'f-07');
  const i = stops.findIndex((s) => s.slot === 'lunch');
  assert.ok(i > 0, stops.map((s) => s.slot).join(','));
  assert.ok(stops[i].arriveAt >= at(12, 12), String(stops[i].arriveAt));
  assert.equal(i, stops.length - 1, stops.map((s) => s.slot).join(','));
});

test('replanTail on the arrival day keeps the hotel rest free (re-plan at 13:00 and 14:05)', () => {
  for (const now of [at(11, 13), at(11, 14, 5)]) {
    const stops = replan({ ...TRIP, visitedIds: ['f-09'], usedKeysToday: ['Nem'], chosenPlaceId: 'f-07', now, lastMealAt: at(11, 11, 30) });
    for (const s of stops.slice(1)) {
      const m = s.arriveAt.getHours() * 60 + s.arriveAt.getMinutes();
      if (s.arriveAt.getDate() === 11) assert.ok(!(m >= 14 * 60 && m < 17 * 60), `${now}: ${s.slot} at ${s.arriveAt}`);
    }
  }
});

// Rest schedule (v3): re-plans respect the active breaks; the chosen stop is cut at a break start.
const V3 = {
  v: 3,
  checkOut: '12:00',
  breaks: [
    { kind: 'lunch', date: '2026-12-11', on: true, start: '14:00', end: '17:00' },
    { kind: 'night', date: '2026-12-11', on: true, start: '00:30', end: '09:00' },
  ],
};

test('replanTail (v3): the chosen stop is cut at the lunch-break start; nothing starts in a break', () => {
  const stops = replan({ tripStartAt: at(11, 9, 30), endAt: at(12, 15), rest: V3, visitedIds: ['f-09'], usedKeysToday: ['Nem'], chosenPlaceId: 'f-07', now: at(11, 13, 30), lastMealAt: at(11, 11) });
  assert.equal(stops[0].placeId, 'f-07');
  assert.deepEqual(stops[0].leaveAt, at(11, 14));
  for (const s of stops.slice(1)) {
    assert.ok(!(s.arriveAt < at(11, 17) && at(11, 14) < s.leaveAt), `${s.slot} ${s.arriveAt}`);
    assert.ok(!(s.arriveAt < at(12, 9) && at(12, 0, 30) < s.leaveAt), `${s.slot} ${s.arriveAt}`);
  }
  assert.ok(stops.some((s) => s.arriveAt.getDate() === 12 && s.arriveAt >= at(12, 9)), 'expected next-day stops from 09:00');
});

test('replanTail (v3): with the lunch break off, the afternoon goes on after 14:00', () => {
  const off = { ...V3, breaks: V3.breaks.map((b) => (b.kind === 'lunch' ? { ...b, on: false } : b)) };
  const stops = replan({ tripStartAt: at(11, 9, 30), endAt: at(12, 15), rest: off, visitedIds: ['f-09'], usedKeysToday: ['Nem'], chosenPlaceId: 'f-07', now: at(11, 13, 30), lastMealAt: at(11, 11) });
  assert.ok(stops[0].leaveAt > at(11, 14));
  assert.ok(stops.slice(1).some((s) => s.arriveAt >= at(11, 14) && s.arriveAt < at(11, 17)), stops.map((s) => s.arriveAt.toTimeString().slice(0, 5)).join(','));
});

// Quán muốn đến: pending must-visit places (trip.rest.mustVisit) stay prioritised while on the trip.
test('rankNextStops: open pending must-visit places come right after the planned stop', () => {
  const items = rank('f-01', { plannedNextId: 'f-09', rest: { ...NO_REST, mustVisit: ['f-03', 'f-02', 'f-01', 'zzz'] } });
  assert.equal(items[0].group, 'planned');
  assert.deepEqual(items.filter((i) => i.group === 'must_visit').map((i) => i.place.id), ['f-03']);
  assert.equal(items[1].place.id, 'f-03');
  assert.equal(items[1].mustVisit, true);
  // f-02 is the same category as f-01: it keeps its group (with the prompt), flagged.
  const f02 = items.find((i) => i.place.id === 'f-02');
  assert.equal(f02.group, 'same_category');
  assert.equal(f02.mustVisit, true);
});

test('replanTail keeps the pending must-visit places of trip.rest.mustVisit', () => {
  const stops = replan({ rest: { ...NO_REST, mustVisit: ['f-05', 'f-01', 'f-07'] } });
  const ids = stops.map((s) => s.placeId);
  assert.equal(ids[0], 'f-07');
  assert.ok(ids.includes('f-05'), ids.join(','));
  assert.equal(stops.find((s) => s.placeId === 'f-05').mustVisit, true);
  assert.ok(!ids.slice(1).includes('f-01'));
});
