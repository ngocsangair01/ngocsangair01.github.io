import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlans } from '../../trip/js/domain/planner.js';
import { mulberry32 } from '../../trip/js/domain/rng.js';
import { isOpenAt, minutesUntilClose } from '../../trip/js/domain/opening-hours.js';
import { PLACES, byId, place } from '../fixtures/places.js';

// 2026-12-11 is a Friday.
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const MIN = 60000;
const LUNCH = { start: '12:00', end: '14:00' };
const NIGHT = { start: '23:00', end: '07:00' };

const SCENARIOS = {
  multiDayWithRest: { startAt: at(11, 10), endAt: at(13, 22), rest: { lunch: LUNCH, night: NIGHT } },
  oneDayNoRest: { startAt: at(12, 8), endAt: at(12, 23), rest: { lunch: null, night: null } },
  fridayNight: { startAt: at(11, 20), endAt: at(12, 4), rest: { lunch: null, night: null } },
  lunchOnly: { startAt: at(13, 9), endAt: at(13, 20), rest: { lunch: LUNCH, night: null } },
};

const run = (scenario, places = PLACES) =>
  generatePlans({ places, ...scenario, rng: mulberry32(42) });

const hhmm = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const allStops = (plan) => plan.days.flatMap((d) => d.stops);

// Independent day key: calendar date of (t - boundary), boundary = night end or 05:00.
function dayKey(t, rest) {
  const boundary = rest.night ? hhmm(rest.night.end) : 5 * 60;
  const d = new Date(t.getTime() - boundary * MIN);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// Concrete rest intervals covering [from - 1 day, to + 1 day].
function restIntervals(rest, from, to) {
  const out = [];
  for (const w of [rest.lunch, rest.night].filter(Boolean)) {
    const s = hhmm(w.start);
    let e = hhmm(w.end);
    if (e <= s) e += 1440;
    for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate() - 1); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      out.push([new Date(d.getTime() + s * MIN), new Date(d.getTime() + e * MIN)]);
    }
  }
  return out;
}

function assertInvariants(name, scenario, plans) {
  const { startAt, endAt, rest } = scenario;
  const rests = restIntervals(rest, startAt, endAt);
  // 8. at most 5 plans, distinct signatures
  assert.ok(plans.length <= 5, `${name}: ${plans.length} plans`);
  assert.equal(new Set(plans.map((p) => p.signature)).size, plans.length, `${name}: duplicate signatures`);
  for (const plan of plans) {
    const stops = allStops(plan);
    const label = `${name}/${plan.id}`;
    // 15. first stop travelMin is 0
    assert.equal(stops[0].travelMin, 0, `${label}: first travelMin`);
    // 2. no placeId repeats
    assert.equal(new Set(stops.map((s) => s.placeId)).size, stops.length, `${label}: repeated place`);
    const keysByDay = new Map();
    let prevLeave = startAt;
    for (const stop of stops) {
      const p = byId(stop.placeId);
      const where = `${label}/${stop.placeId}@${stop.arriveAt.toString().slice(0, 21)}`;
      // 1. open on arrival
      assert.notEqual(isOpenAt(p.hours, stop.arriveAt), false, `${where}: closed on arrival`);
      // 7. never closed_permanently
      assert.notEqual(p.status, 'closed_permanently', `${where}: closed_permanently`);
      // 6. leaveAt <= endAt, chronological
      assert.ok(stop.leaveAt <= endAt, `${where}: leaves after endAt`);
      assert.ok(stop.arriveAt >= prevLeave && stop.leaveAt > stop.arriveAt, `${where}: not chronological`);
      prevLeave = stop.leaveAt;
      // 4. no overlap with rest windows
      for (const [rs, re] of rests) {
        assert.ok(!(stop.arriveAt < re && rs < stop.leaveAt), `${where}: overlaps rest ${rs}–${re}`);
      }
      // 12. unknown-hours places are flagged
      if (isOpenAt(p.hours, stop.arriveAt) === null) assert.ok(stop.warnings.includes('unknown_hours'), `${where}: unknown_hours`);
      // 10. closes_during => leaveAt equals close time
      if (stop.warnings.includes('closes_during')) {
        const close = stop.arriveAt.getTime() + minutesUntilClose(p.hours, stop.arriveAt) * MIN;
        assert.equal(stop.leaveAt.getTime(), close, `${where}: leaveAt != close time`);
      }
      const k = dayKey(stop.arriveAt, rest);
      if (!keysByDay.has(k)) keysByDay.set(k, []);
      keysByDay.get(k).push(p.diversityKey);
    }
    for (const [k, keys] of keysByDay) {
      // 3. no diversityKey repeats within a day; 5. at most 4 stops per day
      assert.equal(new Set(keys).size, keys.length, `${label}: repeated key on ${k}: ${keys}`);
      assert.ok(keys.length <= 4, `${label}: ${keys.length} stops on ${k}`);
    }
    assert.equal(plan.warningCount, stops.reduce((n, s) => n + s.warnings.length, 0), `${label}: warningCount`);
  }
}

for (const [name, scenario] of Object.entries(SCENARIOS)) {
  test(`invariants hold for every plan and stop: ${name}`, () => {
    const plans = run(scenario);
    assert.ok(plans.length > 0, `${name}: no plans`);
    assertInvariants(name, scenario, plans);
  });
}

test('plan ids are plan-<rank>', () => {
  const plans = run(SCENARIOS.multiDayWithRest);
  assert.deepEqual(plans.map((p) => p.id), plans.map((_, i) => `plan-${i + 1}`));
});

test('9. no night rest, Fri 20:00–Sat 04:00: a plan visits an overnight place after midnight', () => {
  const plans = run(SCENARIOS.fridayNight);
  const midnight = at(12, 0);
  const overnight = new Set(PLACES.filter((p) => p.hours.kind === 'weekly' && p.hours.days.some((d) => d.some(([, c]) => c > 1440))).map((p) => p.id));
  const hit = plans.some((plan) => allStops(plan).some((s) => s.arriveAt >= midnight && overnight.has(s.placeId)));
  assert.ok(hit, 'no stop at or after 00:00 at an overnight place');
});

test('10/11. arriving 20 minutes before close gives near_close and closes_during, leaving at close', () => {
  const p = place({ id: 'c-1', category: 'Bánh mì', name: 'x', hours: '06:00–10:20', lat: 20.86, lng: 106.68 });
  const plans = generatePlans({ places: [p], startAt: at(11, 10), endAt: at(11, 12), rest: { lunch: null, night: null }, rng: mulberry32(42) });
  assert.equal(plans.length, 1);
  const [stop] = allStops(plans[0]);
  assert.deepEqual(stop.warnings, ['near_close', 'closes_during']);
  assert.deepEqual(stop.arriveAt, at(11, 10));
  assert.deepEqual(stop.leaveAt, at(11, 10, 20));
});

test('12. an unknown-hours place gets unknown_hours', () => {
  const plans = generatePlans({ places: [byId('f-06')], startAt: at(11, 10), endAt: at(11, 12), rest: { lunch: null, night: null }, rng: mulberry32(42) });
  assert.equal(plans.length, 1);
  assert.ok(allStops(plans[0])[0].warnings.includes('unknown_hours'));
});

test('unverified status and missing coordinates are flagged', () => {
  const plans = generatePlans({ places: [byId('f-08'), byId('f-06')], startAt: at(11, 10), endAt: at(11, 14), rest: { lunch: null, night: null }, rng: mulberry32(42) });
  const stops = plans.flatMap(allStops);
  const ver = stops.find((s) => s.placeId === 'f-08');
  assert.ok(ver.warnings.includes('unverified'));
  for (const s of stops.filter((x) => x.travelMin > 0)) assert.ok(s.warnings.includes('no_coords'), 'leg to/from f-06 has no coords');
  assert.ok(stops.some((s) => s.travelMin > 0), 'expected a second stop');
});

test('13. a 03:30–04:30 window with no open places gives []', () => {
  const weekly = PLACES.filter((p) => p.hours.kind === 'weekly');
  assert.deepEqual(generatePlans({ places: weekly, startAt: at(12, 3, 30), endAt: at(12, 4, 30), rest: { lunch: null, night: null }, rng: mulberry32(42) }), []);
});

test('empty places gives []', () => {
  assert.deepEqual(generatePlans({ places: [], ...SCENARIOS.oneDayNoRest, rng: mulberry32(42) }), []);
});

test('14. endAt <= startAt throws RangeError', () => {
  const rest = { lunch: null, night: null };
  assert.throws(() => generatePlans({ places: PLACES, startAt: at(11, 10), endAt: at(11, 10), rest }), RangeError);
  assert.throws(() => generatePlans({ places: PLACES, startAt: at(11, 10), endAt: at(11, 9), rest }), RangeError);
});

test('16. a gap before opening gives waitMin > 0', () => {
  const p = place({ id: 'w-1', category: 'Nước', name: 'x', hours: '09:00–22:00', lat: 20.86, lng: 106.68 });
  const plans = generatePlans({ places: [p], startAt: at(11, 8), endAt: at(11, 12), rest: { lunch: null, night: null }, rng: mulberry32(42) });
  const [stop] = allStops(plans[0]);
  assert.equal(stop.waitMin, 60);
  assert.deepEqual(stop.arriveAt, at(11, 9));
});

test('waits longer than 180 minutes are skipped', () => {
  const p = place({ id: 'w-2', category: 'Nước', name: 'x', hours: '17:00–22:00', lat: 20.86, lng: 106.68 });
  assert.deepEqual(generatePlans({ places: [p], startAt: at(11, 8), endAt: at(11, 22), rest: { lunch: null, night: null }, rng: mulberry32(42) }), []);
});

test('arrival inside a rest window is moved to the rest end; stay is cut at the next rest start', () => {
  const p = place({ id: 'r-1', category: 'Nước', name: 'x', hours: 'Mở cả ngày', lat: 20.86, lng: 106.68, stay: 90 });
  const rest = { lunch: LUNCH, night: null };
  const [plan] = generatePlans({ places: [p], startAt: at(11, 12, 30), endAt: at(11, 18), rest, rng: mulberry32(42) });
  assert.deepEqual(allStops(plan)[0].arriveAt, at(11, 14));
  const [plan2] = generatePlans({ places: [p], startAt: at(11, 11), endAt: at(11, 18), rest, rng: mulberry32(42) });
  assert.deepEqual(allStops(plan2)[0].leaveAt, at(11, 12));
});

test('days are grouped by trip day with the night-rest end as boundary', () => {
  const plans = run(SCENARIOS.multiDayWithRest);
  const rest = SCENARIOS.multiDayWithRest.rest;
  for (const plan of plans) {
    for (const day of plan.days) {
      assert.ok(day.stops.length > 0);
      assert.equal(new Set(day.stops.map((s) => dayKey(s.arriveAt, rest))).size, 1);
    }
    assert.deepEqual(plan.days.map((d) => d.index), [...plan.days.map((d) => d.index)].sort((a, b) => a - b));
  }
  assert.ok(plans.some((p) => p.days.length > 1), 'expected a multi-day plan');
});

test('from: continues from a place, skipping visited ids and today\'s used keys', () => {
  const from = { placeId: 'f-01', at: at(11, 15), usedKeysToday: ['Bánh mì', 'Bún'], visitedIds: ['f-01', 'f-03'] };
  const scenario = { startAt: at(11, 10), endAt: at(11, 22), rest: { lunch: null, night: null } };
  const plans = generatePlans({ places: PLACES, ...scenario, from, rng: mulberry32(42) });
  assert.ok(plans.length > 0);
  for (const plan of plans) {
    const stops = allStops(plan);
    assert.ok(stops[0].travelMin > 0, 'first leg starts at the from place');
    assert.ok(stops[0].arriveAt >= from.at);
    for (const s of stops) {
      assert.ok(!from.visitedIds.includes(s.placeId));
      assert.ok(!from.usedKeysToday.includes(byId(s.placeId).diversityKey));
    }
    assert.ok(stops.length <= 4);
  }
});

test('from.stopsToday counts toward the daily maximum', () => {
  const from = { placeId: 'f-01', at: at(11, 15), usedKeysToday: [], visitedIds: ['f-01'], stopsToday: 3 };
  const plans = generatePlans({ places: PLACES, startAt: at(11, 10), endAt: at(11, 22), rest: { lunch: null, night: null }, from, rng: mulberry32(42) });
  for (const plan of plans) assert.equal(allStops(plan).length, 1);
});

const day0Seq = (plan) => (plan.days.find((d) => d.index === 0)?.stops ?? []).map((s) => byId(s.placeId).diversityKey).join('>');

test('R9. single-day window: 5 plans with distinct day-0 key sequences', () => {
  const plans = run(SCENARIOS.oneDayNoRest);
  assert.equal(plans.length, 5);
  const seqs = plans.map(day0Seq);
  assert.ok(new Set(seqs).size >= 3, `day-0 sequences: ${seqs.join(' / ')}`);
  assert.equal(new Set(seqs).size, plans.length, `repeated day-0 sequence: ${seqs.join(' / ')}`);
});

test('R9. multi-day trip: no two plans share a day-0 key sequence', () => {
  const plans = run(SCENARIOS.multiDayWithRest);
  assert.equal(plans.length, 5);
  const seqs = plans.map(day0Seq);
  assert.ok(new Set(seqs).size >= 3, `day-0 sequences: ${seqs.join(' / ')}`);
  assert.equal(new Set(seqs).size, plans.length, `repeated day-0 sequence: ${seqs.join(' / ')}`);
});

test('R10. no night rest: an overnight gap longer than 180 minutes does not end a multi-day plan', () => {
  const cats = ['Bánh mì', 'Bún', 'Nước', 'Bánh đa', 'Nem', 'Bánh bèo'];
  const morning = cats.map((category, i) =>
    place({ id: `m-${i}`, category, name: category, hours: '06:00–11:00', lat: 20.86 + i * 0.002, lng: 106.68, stay: 45 }));
  const places = [byId('f-05'), ...morning];
  const scenario = { startAt: at(11, 23, 30), endAt: at(13, 22), rest: { lunch: null, night: null } };
  const plans = generatePlans({ places, ...scenario, rng: mulberry32(42) });
  assert.ok(plans.length > 0);
  const stops = allStops(plans[0]);
  assert.ok(stops.some((s) => s.arriveAt.getDate() === 12), 'expected stops on Saturday');
  assert.ok(stops.some((s) => s.arriveAt.getDate() === 13), 'expected stops on Sunday');
});

test('R11. a fresh plan starts at a warning-free place when one is open', () => {
  const nearClose = place({ id: 'n-1', category: 'Bánh mì', name: 'x', hours: '06:00–10:20', lat: 20.86, lng: 106.68 });
  const fine = place({ id: 'n-2', category: 'Bún', name: 'y', hours: '06:00–22:00', lat: 20.861, lng: 106.68 });
  const plans = generatePlans({ places: [nearClose, fine], startAt: at(11, 10), endAt: at(11, 14), rest: { lunch: null, night: null }, rng: mulberry32(42) });
  assert.ok(plans.length > 0);
  for (const plan of plans) {
    const [first] = allStops(plan);
    assert.equal(first.placeId, 'n-2');
    assert.deepEqual(first.warnings, []);
  }
});

test('17. same seed gives deep-equal output', () => {
  for (const scenario of Object.values(SCENARIOS)) assert.deepEqual(run(scenario), run(scenario));
});

test('mulberry32 is deterministic and in [0, 1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

// Ruling R20: unknown-hours places only between 07:00 and 22:00, and never as a first stop.
test('R20. a 03:30 range never yields an unknown-hours stop', () => {
  for (const endH of [6, 10]) {
    const plans = run({ startAt: at(11, 3, 30), endAt: at(11, endH), rest: { lunch: null, night: null } });
    for (const stop of plans.flatMap(allStops)) {
      if (isOpenAt(byId(stop.placeId).hours, stop.arriveAt) !== null) continue;
      const m = stop.arriveAt.getHours() * 60 + stop.arriveAt.getMinutes();
      assert.ok(m >= 7 * 60 && m <= 22 * 60, `${stop.placeId} at ${stop.arriveAt}`);
    }
    if (endH === 6) assert.ok(!plans.flatMap(allStops).some((s) => s.warnings.includes('unknown_hours')));
  }
});

test('R20. at 03:30 the first stop is an always-open place, not an unknown or unverified one', () => {
  const places = [
    place({ id: 'r-a', category: 'Nước', name: 'always', hours: 'Mở cả ngày' }),
    place({ id: 'r-u', category: 'Bún', name: 'unknown', hours: '' }),
    place({ id: 'r-v', category: 'Nem', name: 'unverified', hours: 'Mở cả ngày', status: 'unverified' }),
  ];
  const plans = run({ startAt: at(11, 3, 30), endAt: at(11, 6), rest: { lunch: null, night: null } }, places);
  assert.ok(plans.length > 0);
  for (const plan of plans) {
    assert.equal(allStops(plan)[0].placeId, 'r-a', plan.signature);
    assert.ok(!allStops(plan).some((s) => s.placeId === 'r-u'), plan.signature);
  }
});

test('R20. at 10:00 an unknown-hours place may be scheduled, but not as the first stop', () => {
  const places = [
    place({ id: 'r-a', category: 'Nước', name: 'always', hours: 'Mở cả ngày' }),
    place({ id: 'r-u', category: 'Bún', name: 'unknown', hours: '' }),
    place({ id: 'r-b', category: 'Nem', name: 'always 2', hours: 'Mở cả ngày' }),
  ];
  const plans = run({ startAt: at(11, 10), endAt: at(11, 16), rest: { lunch: null, night: null } }, places);
  assert.ok(plans.some((p) => allStops(p).some((s) => s.placeId === 'r-u')), 'unknown place is scheduled');
  for (const plan of plans) assert.notEqual(allStops(plan)[0].placeId, 'r-u', plan.signature);
});
