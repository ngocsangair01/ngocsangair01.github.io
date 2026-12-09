import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankNextStops, sameCategoryPrompt, replanTail } from '../../trip/js/domain/next-stop.js';
import { mulberry32 } from '../../trip/js/domain/rng.js';
import { PLACES, byId } from '../fixtures/places.js';

// 2026-12-11 is a Friday.
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const GROUP_ORDER = ['planned', 'other_open', 'other_closed', 'same_category'];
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

test('group order is planned, other_open, other_closed, same_category; sorted by travelMin within group', () => {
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
  assert.equal(g('f-03'), 'other_open'); // 14:00-03:00
  assert.equal(g('f-04'), 'other_closed'); // 06:00-12:00
  assert.equal(g('f-06'), 'other_open'); // unknown hours is not "closed"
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
  assert.equal(g(at(11, 10)), 'other_open');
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
