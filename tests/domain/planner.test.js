import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlans } from '../../trip/js/domain/planner.js';
import { mulberry32 } from '../../trip/js/domain/rng.js';
import { isOpenAt, minutesUntilClose } from '../../trip/js/domain/opening-hours.js';
import { SLOTS, FILLING_KINDS, MEAL_GAP_MIN } from '../../trip/js/domain/config.js';
import { mapPlaces } from '../../trip/js/data/sheet-v1-mapper.js';
import { DEMO_ROWS } from '../fixtures/hp-rows.js';
import { scheduleOf, breakIntervals, defaultBreaks, applyEdits } from '../../trip/js/domain/rest-schedule.js';
import { PLACES, place } from '../fixtures/places.js';

// 2026-12-11 is a Friday.
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const MIN = 60000;
const HOTEL = { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '08:00' };

const quiet = (fn) => {
  const w = mock.method(console, 'warn', () => {});
  try {
    return fn();
  } finally {
    w.mock.restore();
  }
};
const HP = quiet(() => mapPlaces(DEMO_ROWS));
const ALL = [...HP, ...PLACES];
const byId = (id) => ALL.find((p) => p.id === id);

const SCENARIOS = {
  // Case (a): arrive 09:30, leave next day 15:00, check-in 14:00, checkout 12:00, wake 08:00.
  arriveAndLeave: { startAt: at(11, 9, 30), endAt: at(12, 15), rest: HOTEL },
  threeDays: { startAt: at(11, 7), endAt: at(13, 20), rest: HOTEL },
  dayTrip: { startAt: at(12, 8), endAt: at(12, 23), rest: HOTEL },
  noHotel: { startAt: at(11, 10), endAt: at(12, 22), rest: {} },
  legacyRest: { startAt: at(11, 10), endAt: at(11, 23), rest: { lunch: { start: '12:00', end: '14:00' }, night: { start: '23:00', end: '07:00' } } },
};

const run = (scenario, places = HP) => generatePlans({ places, ...scenario, rng: mulberry32(42) });
const NOT_OPEN = 'Không mở cửa trong thời gian chuyến đi';
const NO_SLOT = 'Không còn khung giờ phù hợp';
const runMust = (scenario, mustVisitIds, places = HP) => generatePlans({ places, ...scenario, mustVisitIds, rng: mulberry32(42) });
const allStops = (plan) => plan.days.flatMap((d) => d.stops);
const minuteOf = (t) => t.getHours() * 60 + t.getMinutes();
const hhmm = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const slotOf = (code) => SLOTS.find((s) => s.code === code);
const isFilling = (stop) => FILLING_KINDS.includes(stop.kind);

// The slot window contains the arrival (00:00–04:59 counts as the previous evening, e.g. 00:30 = 24:30).
function inWindow(stop, startAt) {
  const slot = slotOf(stop.slot);
  let m = minuteOf(stop.arriveAt);
  if (m < 5 * 60) m += 1440;
  // Arrival day from 08:30: lunch opens at the arrival time.
  const from = slot.code === 'lunch' && stop.arriveAt.toDateString() === startAt.toDateString() && minuteOf(startAt) >= 8 * 60 + 30 ? minuteOf(startAt) : hhmm(slot.from);
  return slot && m >= from && m <= hhmm(slot.to);
}

function assertInvariants(name, { startAt, endAt, rest }, plans, { fresh = true, tripStartAt = startAt } = {}) {
  const breaks = breakIntervals(scheduleOf(rest, tripStartAt, endAt), tripStartAt, endAt);
  assert.ok(plans.length <= 5, `${name}: ${plans.length} plans`);
  assert.equal(new Set(plans.map((p) => p.signature)).size, plans.length, `${name}: duplicate signatures`);
  for (const plan of plans) {
    const stops = allStops(plan);
    const label = `${name}/${plan.id}`;
    if (fresh) {
      assert.equal(stops[0].travelMin, 0, `${label}: first travelMin`);
      assert.deepEqual(stops[0].warnings, [], `${label}: first stop has warnings`);
    }
    assert.equal(new Set(stops.map((s) => s.placeId)).size, stops.length, `${label}: repeated place`);
    let prev = null;
    let lastMeal = null;
    for (const stop of stops) {
      const p = byId(stop.placeId);
      const where = `${label}/${stop.placeId}@${stop.arriveAt.toString().slice(0, 21)}/${stop.slot}`;
      assert.notEqual(isOpenAt(p.hours, stop.arriveAt), false, `${where}: closed on arrival`);
      assert.notEqual(p.status, 'closed_permanently', `${where}: closed_permanently`);
      assert.ok(stop.arriveAt >= startAt && stop.leaveAt <= endAt, `${where}: outside the trip`);
      assert.ok(!prev || stop.arriveAt >= prev.leaveAt, `${where}: not chronological`);
      assert.ok(stop.leaveAt > stop.arriveAt, `${where}: empty stay`);
      // (c) the slot window contains the arrival; slot, label and kind are consistent.
      assert.ok(inWindow(stop, startAt), `${where}: arrival outside the ${stop.slot} window`);
      assert.equal(stop.slotLabel, slotOf(stop.slot).label, `${where}: slotLabel`);
      // A must-visit fallback stop keeps its own kind in another slot.
      if (!stop.mustVisit) assert.ok(slotOf(stop.slot).kinds.includes(stop.kind), `${where}: kind ${stop.kind}`);
      assert.ok(p.kinds.includes(stop.kind), `${where}: place is not ${stop.kind}`);
      // (b) two "bữa no" stops are >= 120 min apart (leave -> arrive).
      if (isFilling(stop)) {
        if (lastMeal) assert.ok(stop.arriveAt - lastMeal.leaveAt >= MEAL_GAP_MIN * MIN, `${where}: meal ${Math.round((stop.arriveAt - lastMeal.leaveAt) / MIN)} min after the previous one`);
        lastMeal = stop;
      }
      // R20: unknown hours only 07:00–22:00 and flagged.
      if (isOpenAt(p.hours, stop.arriveAt) === null) {
        assert.ok(stop.warnings.includes('unknown_hours'), `${where}: unknown_hours`);
        assert.ok(minuteOf(stop.arriveAt) >= 7 * 60 && minuteOf(stop.arriveAt) <= 22 * 60, `${where}: unknown hours outside 07–22`);
      }
      if (stop.warnings.includes('closes_during')) {
        const close = stop.arriveAt.getTime() + minutesUntilClose(p.hours, stop.arriveAt) * MIN;
        assert.equal(stop.leaveAt.getTime(), close, `${where}: leaveAt != close time`);
      }
      // Rest schedule: no stop starts inside an active break, and a stay is cut at the break start.
      for (const b of breaks) assert.ok(!(stop.arriveAt < b.to && b.from < stop.leaveAt), `${where}: overlaps ${b.kind} ${b.from}–${b.to}`);
      prev = stop;
    }
    for (const day of plan.days) {
      // Must-visit places may share a category on one day (spec "Quán muốn đến"); auto-filled ones may not.
      const keys = day.stops.filter((s) => !s.mustVisit).map((s) => byId(s.placeId).diversityKey);
      assert.equal(new Set(keys).size, keys.length, `${label}: repeated key on day ${day.index}: ${keys}`);
      assert.ok(day.stops.length > 0, `${label}: empty day ${day.index}`);
    }
    assert.deepEqual(plan.days.map((d) => d.index), [...plan.days.map((d) => d.index)].sort((a, b) => a - b));
    assert.equal(plan.warningCount, stops.reduce((n, s) => n + s.warnings.length, 0), `${label}: warningCount`);
    const times = plan.markers.map((m) => m.at.getTime());
    assert.deepEqual(times, [...times].sort((a, b) => a - b), `${label}: markers not sorted`);
  }
}

for (const [name, scenario] of Object.entries(SCENARIOS)) {
  test(`invariants hold for every plan and stop: ${name}`, () => {
    const plans = run(scenario);
    assert.ok(plans.length > 0, `${name}: no plans`);
    assertInvariants(name, scenario, plans);
  });
}

const slotsOfDay = (plan, index) => (plan.days.find((d) => d.index === index)?.stops ?? []).map((s) => s.slot);

test('(a) arrival day: lunch, afternoon snack/drink, nothing 14:00–17:00, dinner, fun, late', () => {
  const plans = run(SCENARIOS.arriveAndLeave);
  assert.equal(plans.length, 5);
  const day0 = slotsOfDay(plans[0], 0);
  assert.match(day0.join(','), /^lunch,afternoon(,afternoon)?,dinner,fun,late$/, day0.join(','));
  for (const plan of plans) {
    for (const stop of plan.days.find((d) => d.index === 0).stops) {
      const m = minuteOf(stop.arriveAt);
      assert.ok(!(m >= 14 * 60 && m < 17 * 60), `${plan.id}: ${stop.slot} starts at ${stop.arriveAt}`);
    }
  }
});

test('(a) leaving day: breakfast, morning drink, lunch finished before 15:00', () => {
  const plans = run(SCENARIOS.arriveAndLeave);
  const day1 = plans[0].days.find((d) => d.index === 1);
  assert.deepEqual(day1.stops.slice(0, 3).map((s) => s.slot), ['breakfast', 'morning_drink', 'lunch'], slotsOfDay(plans[0], 1).join(','));
  const lunch = day1.stops.find((s) => s.slot === 'lunch');
  assert.ok(lunch.leaveAt <= at(12, 15));
  assert.ok(day1.stops[0].arriveAt >= at(12, 8), 'breakfast after waking up');
});

test('(a) leaving day: lunch starts at or after checkout (trả phòng → ăn trưa)', () => {
  for (const plan of run(SCENARIOS.arriveAndLeave)) {
    const lunch = plan.days.find((d) => d.index === 1)?.stops.find((s) => s.slot === 'lunch');
    if (lunch) assert.ok(lunch.arriveAt >= at(12, 12), `${plan.id}: lunch at ${lunch.arriveAt}`);
  }
  const day1 = run(SCENARIOS.arriveAndLeave)[0].days.find((d) => d.index === 1);
  assert.ok(day1.stops.some((s) => s.slot === 'lunch'), 'leaving-day lunch kept');
  // Checkout after the lunch window (14:00 > 13:30): lunch is not moved.
  const late = run({ ...SCENARIOS.arriveAndLeave, endAt: at(12, 18), rest: { ...HOTEL, checkOut: '14:00' } })[0];
  const lunch2 = late.days.find((d) => d.index === 1).stops.find((s) => s.slot === 'lunch');
  assert.ok(lunch2 && lunch2.arriveAt < at(12, 14), String(lunch2?.arriveAt));
});

// ---- review fixes ----
const lastDayStops = (plan) => plan.days.at(-1).stops;

test('leaving day: nothing is scheduled after lunch; every stop leaves >= 30 min before Giờ về', () => {
  for (const scenario of [SCENARIOS.arriveAndLeave, SCENARIOS.threeDays]) {
    for (const plan of run(scenario)) {
      const last = plan.days.find((d) => d.index === Math.max(...plan.days.map((x) => x.index)));
      const i = last.stops.findIndex((s) => s.slot === 'lunch');
      if (i !== -1) assert.equal(i, last.stops.length - 1, `${plan.id}: ${last.stops.map((s) => s.slot)}`);
      for (const s of lastDayStops(plan)) assert.ok(s.leaveAt <= new Date(scenario.endAt - 30 * MIN), `${plan.id}: ${s.slot} leaves ${s.leaveAt}`);
    }
  }
  assert.ok(run(SCENARIOS.arriveAndLeave)[0].days.at(-1).stops.some((s) => s.slot === 'lunch'));
});

test('a day trip keeps its evening (the after-lunch rule is for the leaving day after a night)', () => {
  const slots = run(SCENARIOS.dayTrip)[0].days[0].stops.map((s) => s.slot);
  assert.ok(slots.includes('dinner') && slots.includes('afternoon'), slots.join(','));
});

test('arrival at or after 08:30: no breakfast / morning drink on day 0, lunch opens at the arrival', () => {
  const scenario = { startAt: at(11, 9), endAt: at(12, 15), rest: HOTEL };
  const plans = run(scenario);
  for (const plan of plans) {
    const day0 = plan.days.find((d) => d.index === 0).stops.map((s) => s.slot);
    assert.ok(!day0.includes('breakfast') && !day0.includes('morning_drink'), `${plan.id}: ${day0}`);
  }
  const [first] = allStops(plans[0]);
  assert.equal(first.slot, 'lunch');
  assert.ok(first.arriveAt < at(11, 10, 30), String(first.arriveAt));
  assertInvariants('arrive0900', scenario, plans.map((p) => p)); // windows: lunch may start at 09:00
});

test('arrival before 08:30 keeps breakfast on day 0', () => {
  const [plan] = run({ startAt: at(11, 8), endAt: at(12, 15), rest: HOTEL });
  assert.equal(allStops(plan)[0].slot, 'breakfast');
});

test('markers carry their trip-day index', () => {
  const [plan] = run(SCENARIOS.arriveAndLeave);
  const dayOf = (kind) => plan.markers.find((m) => m.kind === kind).day;
  assert.deepEqual(['arrive', 'nap', 'nap_end', 'night', 'wake', 'checkout', 'leave'].map(dayOf), [0, 0, 0, 0, 1, 1, 1]);
});

test('(b) meal-only places: consecutive meals are >= 120 minutes apart', () => {
  const cats = ['Bún', 'Bánh đa', 'Nem', 'Phở', 'Cơm', 'Lẩu'];
  const meals = cats.map((category, i) =>
    place({ id: `meal-${i}`, category, name: category, hours: 'Mở cả ngày', lat: 20.86 + i * 0.001, lng: 106.68, kinds: ['meal', 'late', 'breakfast'] }));
  const scenario = { startAt: at(11, 7), endAt: at(12, 23), rest: HOTEL };
  const plans = generatePlans({ places: meals, ...scenario, rng: mulberry32(3) });
  assert.ok(plans.length > 0);
  assert.ok(plans.every((p) => allStops(p).length >= 4), 'expected several meals');
  for (const plan of plans) {
    const stops = allStops(plan);
    for (let i = 1; i < stops.length; i++) {
      assert.ok(stops[i].arriveAt - stops[i - 1].leaveAt >= MEAL_GAP_MIN * MIN, `${plan.id}: ${stops[i - 1].slot} -> ${stops[i].slot}`);
    }
  }
});

test('(d) a 03:30–04:30 range returns only always-open places or [] without throwing', () => {
  for (const places of [HP, ALL, PLACES]) {
    const plans = run({ startAt: at(12, 3, 30), endAt: at(12, 4, 30), rest: HOTEL }, places);
    for (const stop of plans.flatMap(allStops)) assert.equal(byId(stop.placeId).hours.kind, 'always');
  }
  assert.deepEqual(run({ startAt: at(12, 3, 30), endAt: at(12, 4, 30), rest: {} }, HP.filter((p) => p.hours.kind === 'weekly')), []);
});

const markerAt = (plan, kind) => plan.markers.filter((m) => m.kind === kind).map((m) => m.at.getTime());
const V3 = (startAt, endAt, edits = {}, checkOut = '12:00') => ({ v: 3, checkOut, breaks: applyEdits(defaultBreaks(startAt, endAt), edits) });

test('(e) markers: arrive, nghỉ trưa, hết nghỉ trưa, nghỉ đêm, thức dậy, trả phòng, leave', () => {
  const [plan] = run(SCENARIOS.arriveAndLeave);
  assert.deepEqual(markerAt(plan, 'arrive'), [at(11, 9, 30).getTime()]);
  assert.deepEqual(markerAt(plan, 'nap'), [at(11, 14).getTime()]);
  assert.deepEqual(markerAt(plan, 'nap_end'), [at(11, 17).getTime()]);
  assert.deepEqual(markerAt(plan, 'night'), [at(11, 23).getTime()]);
  assert.deepEqual(markerAt(plan, 'wake'), [at(12, 8).getTime()]);
  assert.deepEqual(markerAt(plan, 'checkout'), [at(12, 12).getTime()]);
  assert.deepEqual(markerAt(plan, 'leave'), [at(12, 15).getTime()]);
  const label = (kind) => plan.markers.find((m) => m.kind === kind).label;
  assert.deepEqual(['nap', 'nap_end', 'night', 'wake', 'checkout', 'leave'].map(label), ['Nghỉ trưa', 'Hết nghỉ trưa', 'Nghỉ đêm', 'Thức dậy', 'Trả phòng', 'Lên đường về']);
  for (const kind of ['checkin', 'rest', 'rest_end', 'sleep']) assert.deepEqual(markerAt(plan, kind), [], kind);
});

test('(e) every night-day rests 14:00–17:00 (not the leaving day); nothing starts meanwhile', () => {
  const plans = run(SCENARIOS.threeDays);
  const [plan] = plans;
  assert.deepEqual(markerAt(plan, 'nap'), [at(11, 14).getTime(), at(12, 14).getTime()]);
  assert.deepEqual(markerAt(plan, 'nap_end'), [at(11, 17).getTime(), at(12, 17).getTime()]);
  assert.deepEqual(markerAt(plan, 'night'), [at(11, 23).getTime(), at(12, 23).getTime()]);
  assert.deepEqual(markerAt(plan, 'checkout'), [at(13, 12).getTime()]);
  for (const p of plans) {
    for (const s of allStops(p)) {
      const m = minuteOf(s.arriveAt);
      if (s.arriveAt.getDate() !== 13) assert.ok(!(m >= 14 * 60 && m < 17 * 60), `${p.id}: ${s.slot} at ${s.arriveAt}`);
    }
  }
  assert.equal(plan.days.length, 3);
});

test('arrival 15:00: the lunch break is clipped to 15:00–17:00; arrival 18:00: that lunch break is dropped', () => {
  const [p15] = run({ startAt: at(11, 15), endAt: at(12, 15), rest: V3(at(11, 15), at(12, 15)) });
  assert.deepEqual(markerAt(p15, 'nap'), [at(11, 15).getTime()]);
  assert.deepEqual(markerAt(p15, 'nap_end'), [at(11, 17).getTime()]);
  for (const s of p15.days[0].stops) assert.ok(s.arriveAt >= at(11, 17), `${s.slot} at ${s.arriveAt}`);
  const [p18] = run({ startAt: at(11, 18), endAt: at(12, 15), rest: V3(at(11, 18), at(12, 15)) });
  assert.deepEqual(markerAt(p18, 'nap'), []);
  assert.deepEqual(markerAt(p18, 'night'), [at(11, 23).getTime()]);
});

test('a toggled-off lunch break lets a slot be filled between 14:00 and 17:00', () => {
  const lunchOff = V3(at(11, 9, 30), at(12, 15), { 'lunch:2026-12-11': { on: false, start: '14:00', end: '17:00' } });
  const scenario = { startAt: at(11, 9, 30), endAt: at(12, 15), rest: lunchOff };
  const plans = run(scenario);
  assertInvariants('lunchOff', scenario, plans);
  assert.deepEqual(markerAt(plans[0], 'nap'), []);
  // A place open only 14:00–17:00 fits the afternoon when the break is off, and is "not open" when it is on.
  const midday = place({ id: 'md-1', category: 'Khác', name: 'chè giữa trưa', hours: '14:00–17:00', lat: 20.86, lng: 106.68, kinds: ['snack'] });
  const off = runMust(scenario, ['md-1'], [...HP, midday]);
  for (const plan of off) {
    const stop = allStops(plan).find((s) => s.placeId === 'md-1');
    assert.ok(stop && minuteOf(stop.arriveAt) >= 14 * 60 && minuteOf(stop.arriveAt) < 17 * 60, `${plan.id}: ${stop?.arriveAt}`);
  }
  const [on] = runMust({ ...scenario, rest: V3(at(11, 9, 30), at(12, 15)) }, ['md-1'], [...HP, midday]);
  assert.deepEqual(on.unplaced, [{ placeId: 'md-1', reason: NOT_OPEN }]);
});

test('night break 00:30 → 09:00: ăn đêm until 00:30, the next day starts at 09:00', () => {
  const rest = V3(at(11, 9, 30), at(12, 15), { 'night:2026-12-11': { on: true, start: '00:30', end: '09:00' } });
  const scenario = { startAt: at(11, 9, 30), endAt: at(12, 15), rest };
  const plans = run(scenario);
  assertInvariants('lateNight', scenario, plans);
  for (const plan of plans) {
    for (const s of plan.days.find((d) => d.index === 1)?.stops ?? []) assert.ok(s.arriveAt >= at(12, 9), `${plan.id}: ${s.slot} at ${s.arriveAt}`);
    for (const s of plan.days[0].stops) assert.ok(s.leaveAt <= at(12, 0, 30), `${plan.id}: ${s.slot} leaves ${s.leaveAt}`);
  }
  // A late-only place opening at 23:30 fits before a 00:30 night break, not before the default 23:00 one.
  const owl = place({ id: 'owl', category: 'Khác', name: 'cháo đêm', hours: '23:30–03:00', lat: 20.86, lng: 106.68, kinds: ['late'] });
  const owlStop = (r) => generatePlans({ places: [owl], startAt: at(11, 21), endAt: at(12, 15), rest: r, rng: mulberry32(1) }).flatMap(allStops)[0];
  const ok = owlStop(rest);
  assert.ok(ok && ok.arriveAt >= at(11, 23, 30) && ok.leaveAt <= at(12, 0, 30), String(ok?.arriveAt));
  assert.equal(owlStop(V3(at(11, 9, 30), at(12, 15))), undefined);
  assert.deepEqual(markerAt(plans[0], 'night'), [at(12, 0, 30).getTime()]);
  assert.deepEqual(markerAt(plans[0], 'wake'), [at(12, 9).getTime()]);
});

test('a toggled-off night break: the next day starts at 08:00 and ăn đêm runs to 00:30', () => {
  const rest = V3(at(11, 9, 30), at(12, 15), { 'night:2026-12-11': { on: false, start: '23:00', end: '10:00' } });
  const [plan] = run({ startAt: at(11, 9, 30), endAt: at(12, 15), rest });
  assert.deepEqual(markerAt(plan, 'night'), []);
  assert.equal(plan.days[1].stops[0].slot, 'breakfast');
  assert.ok(plan.days[1].stops[0].arriveAt >= at(12, 8) && plan.days[1].stops[0].arriveAt < at(12, 10));
});

test('a stop running into a break is cut at the break start (old rule)', () => {
  const always = place({ id: 'cut-1', category: 'Nước', name: 'trà', hours: 'Mở cả ngày', lat: 20.86, lng: 106.68, stay: 150, kinds: ['drink'] });
  const meal = place({ id: 'cut-0', category: 'Bún', name: 'bún', hours: 'Mở cả ngày', lat: 20.861, lng: 106.68 });
  const plans = generatePlans({ places: [meal, always], startAt: at(11, 9, 30), endAt: at(12, 15), rest: V3(at(11, 9, 30), at(12, 15)), rng: mulberry32(1) });
  const tea = plans.flatMap(allStops).find((s) => s.placeId === 'cut-1' && s.arriveAt.getDate() === 11 && s.arriveAt < at(11, 14));
  assert.ok(tea, 'expected the drink before the lunch break');
  assert.ok(tea.leaveAt <= at(11, 14), String(tea.leaveAt));
});

test('a day trip and trips without breaks have no rest markers', () => {
  for (const scenario of [SCENARIOS.dayTrip, SCENARIOS.noHotel, SCENARIOS.legacyRest]) {
    const [plan] = run(scenario);
    for (const kind of ['nap', 'nap_end', 'night', 'wake', 'checkout']) assert.deepEqual(markerAt(plan, kind), [], kind);
    assert.deepEqual(markerAt(plan, 'arrive'), [scenario.startAt.getTime()]);
    assert.deepEqual(markerAt(plan, 'leave'), [scenario.endAt.getTime()]);
  }
});

test('v1 stored rest: breaks follow the v1 times on night-days', () => {
  const rest = { lunch: { start: '12:00', end: '14:00' }, night: { start: '22:00', end: '09:00' } };
  const scenario = { startAt: at(11, 9, 30), endAt: at(12, 20), rest };
  const plans = run(scenario);
  assertInvariants('v1', scenario, plans);
  assert.deepEqual(markerAt(plans[0], 'nap'), [at(11, 12).getTime()]);
  assert.deepEqual(markerAt(plans[0], 'wake'), [at(12, 9).getTime()]);
  assert.deepEqual(markerAt(plans[0], 'checkout'), []);
});

test('the next day starts at the wake-up time (v2 wake = night end)', () => {
  const plans = run({ ...SCENARIOS.arriveAndLeave, rest: { ...HOTEL, wake: '09:00' } });
  for (const plan of plans) {
    for (const s of plan.days.find((d) => d.index === 1)?.stops ?? []) assert.ok(s.arriveAt >= at(12, 9), `${plan.id}: ${s.slot} at ${s.arriveAt}`);
  }
});

test('a second stop in the afternoon slot is of the other kind (snack then drink, or drink then snack)', () => {
  let pairs = 0;
  for (const plan of run(SCENARIOS.arriveAndLeave)) {
    for (const day of plan.days) {
      const afternoon = day.stops.filter((s) => s.slot === 'afternoon');
      if (afternoon.length < 2) continue;
      pairs++;
      assert.notEqual(afternoon[0].kind, afternoon[1].kind, `${plan.id} day ${day.index}`);
    }
  }
  assert.ok(pairs > 0, 'expected a two-stop afternoon');
});

test('stops carry slot, slotLabel and the matched kind', () => {
  const [plan] = run(SCENARIOS.arriveAndLeave);
  const [first] = allStops(plan);
  assert.equal(first.slot, 'lunch');
  assert.equal(first.slotLabel, 'Bữa trưa');
  assert.equal(first.kind, 'meal');
});

test('plan ids are plan-<rank>', () => {
  const plans = run(SCENARIOS.arriveAndLeave);
  assert.deepEqual(plans.map((p) => p.id), plans.map((_, i) => `plan-${i + 1}`));
});

const day0Seq = (plan) => (plan.days.find((d) => d.index === 0)?.stops ?? []).map((s) => `${s.slot}=${byId(s.placeId).diversityKey}`).join('>');

test('up to 5 plans with distinct day-0 slot→place sequences', () => {
  for (const name of ['arriveAndLeave', 'dayTrip']) {
    const plans = run(SCENARIOS[name]);
    assert.equal(plans.length, 5, name);
    const seqs = plans.map(day0Seq);
    assert.equal(new Set(seqs).size, plans.length, `${name}: ${seqs.join(' / ')}`);
  }
});

test('a slot is left empty rather than filled with a far-off kind: no snack in a meal slot', () => {
  for (const plan of run(SCENARIOS.arriveAndLeave)) {
    for (const s of allStops(plan)) if (['lunch', 'dinner'].includes(s.slot)) assert.equal(s.kind, 'meal');
  }
});

test('near_close and closes_during are flagged; the stay is cut at closing time', () => {
  const p = place({ id: 'c-1', category: 'Bún', name: 'x', hours: '06:00–11:20', lat: 20.86, lng: 106.68 });
  const plans = generatePlans({ places: [p], startAt: at(11, 11), endAt: at(11, 13), rest: {}, rng: mulberry32(42) });
  assert.equal(plans.length, 1);
  const [stop] = allStops(plans[0]);
  assert.deepEqual(stop.warnings, ['near_close', 'closes_during']);
  assert.deepEqual(stop.arriveAt, at(11, 11));
  assert.deepEqual(stop.leaveAt, at(11, 11, 20));
});

test('unverified status and missing coordinates are flagged (not on the first stop)', () => {
  const first = place({ id: 'u-0', category: 'Bún', name: 'first', hours: 'Mở cả ngày', lat: 20.86, lng: 106.68 });
  const ver = place({ id: 'u-1', category: 'Nước', name: 'chè', hours: '09:00–22:30', lat: 20.864, lng: 106.692, status: 'unverified' });
  const noCoords = place({ id: 'u-2', category: 'Bánh bèo', name: 'bèo', hours: 'Mở cả ngày' });
  const plans = generatePlans({ places: [first, ver, noCoords], startAt: at(11, 11), endAt: at(11, 16), rest: {}, rng: mulberry32(42) });
  const stops = plans.flatMap(allStops);
  assert.ok(stops.find((s) => s.placeId === 'u-1')?.warnings.includes('unverified'));
  assert.ok(stops.find((s) => s.placeId === 'u-2')?.warnings.includes('no_coords'));
});

test('a stop waits inside its window for the place to open', () => {
  const p = place({ id: 'w-1', category: 'Bún', name: 'x', hours: '11:00–14:00', lat: 20.86, lng: 106.68 });
  const plans = generatePlans({ places: [p], startAt: at(11, 10, 30), endAt: at(11, 14), rest: {}, rng: mulberry32(42) });
  const [stop] = allStops(plans[0]);
  assert.deepEqual(stop.arriveAt, at(11, 11));
  assert.equal(stop.waitMin, 30);
});

test('empty places gives []; endAt <= startAt throws RangeError', () => {
  assert.deepEqual(run(SCENARIOS.dayTrip, []), []);
  assert.throws(() => generatePlans({ places: HP, startAt: at(11, 10), endAt: at(11, 10), rest: HOTEL }), RangeError);
  assert.throws(() => generatePlans({ places: HP, startAt: at(11, 10), endAt: at(11, 9), rest: HOTEL }), RangeError);
});

test('R11. a fresh plan starts at a warning-free place when one is open', () => {
  const nearClose = place({ id: 'n-1', category: 'Bún', name: 'x', hours: '06:00–11:20', lat: 20.86, lng: 106.68 });
  const fine = place({ id: 'n-2', category: 'Nem', name: 'y', hours: '06:00–22:00', lat: 20.861, lng: 106.68 });
  const plans = generatePlans({ places: [nearClose, fine], startAt: at(11, 11), endAt: at(11, 14), rest: {}, rng: mulberry32(42) });
  assert.ok(plans.length > 0);
  for (const plan of plans) {
    const [first] = allStops(plan);
    assert.equal(first.placeId, 'n-2');
    assert.deepEqual(first.warnings, []);
  }
});

test('R20. at 10:00 an unknown-hours place may be scheduled, but not as the first stop', () => {
  const places = [
    place({ id: 'r-a', category: 'Nem', name: 'always', hours: 'Mở cả ngày', lat: 20.86, lng: 106.68 }),
    place({ id: 'r-u', category: 'Bánh bèo', name: 'unknown', hours: '', lat: 20.861, lng: 106.68 }),
    place({ id: 'r-b', category: 'Nước', name: 'always 2', hours: 'Mở cả ngày', lat: 20.862, lng: 106.68 }),
  ];
  const plans = run({ startAt: at(11, 10, 30), endAt: at(11, 16), rest: {} }, places);
  assert.ok(plans.some((p) => allStops(p).some((s) => s.placeId === 'r-u')), 'unknown place is scheduled');
  for (const plan of plans) assert.notEqual(allStops(plan)[0].placeId, 'r-u', plan.signature);
});

test('R20. an unknown-hours late-night place is never planned after 22:00', () => {
  const places = [byId('p-004'), place({ id: 'd-1', category: 'Bún', name: 'dinner', hours: 'Mở cả ngày', lat: 20.86, lng: 106.68 })];
  const plans = run({ startAt: at(11, 17), endAt: at(12, 1), rest: {} }, places);
  assert.ok(plans.length > 0);
  for (const s of plans.flatMap(allStops)) {
    if (s.placeId === 'p-004') assert.ok(minuteOf(s.arriveAt) <= 22 * 60 && minuteOf(s.arriveAt) >= 7 * 60, String(s.arriveAt));
  }
});

test('from: continues from a place, skipping visited ids and today\'s used keys; honours the last meal', () => {
  const from = { placeId: 'hp-04', at: at(11, 12), usedKeysToday: ['Bún', 'Nước'], visitedIds: ['hp-04', 'hp-07'], lastMealAt: at(11, 12) };
  const scenario = { startAt: at(11, 11), endAt: at(11, 23), rest: HOTEL };
  const plans = generatePlans({ places: HP, ...scenario, from, rng: mulberry32(42) });
  assert.ok(plans.length > 0);
  assertInvariants('from', scenario, plans, { fresh: false });
  for (const plan of plans) {
    const stops = allStops(plan);
    assert.ok(stops[0].travelMin > 0, 'first leg starts at the from place');
    assert.ok(stops[0].arriveAt >= from.at);
    assert.deepEqual(markerAt(plan, 'arrive'), []);
    for (const s of stops) {
      assert.ok(!from.visitedIds.includes(s.placeId));
      assert.ok(!from.usedKeysToday.includes(byId(s.placeId).diversityKey));
      if (isFilling(s)) assert.ok(s.arriveAt - from.lastMealAt >= MEAL_GAP_MIN * MIN, `${s.slot} too soon after the last meal`);
    }
  }
});

test('same seed gives deep-equal output', () => {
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

test('a three-day plan with the realistic data set is generated quickly', () => {
  const t0 = Date.now();
  run({ startAt: at(11, 7), endAt: at(14, 22), rest: HOTEL }, ALL);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});

// ---- Quán muốn đến (spec update 2026-12-10 (2)) ----
const ids = (plan) => allStops(plan).map((s) => s.placeId);

test('must-visit: 3 feasible places appear in every plan, flagged, counted; rules still hold', () => {
  const must = ['hp-15', 'hp-12', 'hp-03'];
  for (const scenario of [SCENARIOS.arriveAndLeave, { ...SCENARIOS.arriveAndLeave, rest: { v: 3, checkOut: '12:00', breaks: defaultBreaks(at(11, 9, 30), at(12, 15)) } }]) {
    const plans = runMust(scenario, must);
    assert.ok(plans.length > 1);
    assertInvariants('must', scenario, plans);
    for (const plan of plans) {
      for (const id of must) assert.ok(ids(plan).includes(id), `${plan.id} misses ${id}`);
      assert.deepEqual(plan.mustVisit, { placed: 3, total: 3 });
      assert.deepEqual(plan.unplaced, []);
      for (const s of allStops(plan)) assert.equal(Boolean(s.mustVisit), must.includes(s.placeId), s.placeId);
    }
  }
});

test('must-visit: plans without must-visit places report 0/0 and no unplaced', () => {
  const [plan] = run(SCENARIOS.arriveAndLeave);
  assert.deepEqual(plan.mustVisit, { placed: 0, total: 0 });
  assert.deepEqual(plan.unplaced, []);
  assert.ok(allStops(plan).every((s) => !s.mustVisit));
});

test('must-visit: a place closed for the whole trip is unplaced with a reason; the others are planned', () => {
  const owl = place({ id: 'owl-1', category: 'Bún', name: 'bún 3h sáng', hours: '03:00–04:00', lat: 20.86, lng: 106.68, kinds: ['meal'] });
  const plans = runMust(SCENARIOS.arriveAndLeave, ['owl-1', 'hp-15'], [...HP, owl]);
  assert.ok(plans.length > 0);
  for (const plan of plans) {
    assert.ok(ids(plan).includes('hp-15'));
    assert.deepEqual(plan.unplaced, [{ placeId: 'owl-1', reason: NOT_OPEN }]);
    assert.deepEqual(plan.mustVisit, { placed: 1, total: 2 });
  }
});

test('must-visit: two places of the same category in a 1-day trip are both placed', () => {
  const plans = runMust(SCENARIOS.dayTrip, ['hp-04', 'hp-03']);
  assertInvariants('sameCat', SCENARIOS.dayTrip, plans);
  for (const plan of plans) {
    assert.ok(ids(plan).includes('hp-04') && ids(plan).includes('hp-03'), `${plan.id}: ${ids(plan)}`);
    assert.equal(plan.days.length, 1);
  }
});

test('must-visit: more places than fitting slots -> unplaced "Không còn khung giờ phù hợp"', () => {
  const scenario = { startAt: at(12, 11), endAt: at(12, 15), rest: {} };
  const plans = runMust(scenario, ['hp-04', 'hp-06', 'hp-05']);
  assert.ok(plans.length > 0);
  for (const plan of plans) {
    assert.equal(plan.mustVisit.placed, 1);
    assert.equal(plan.unplaced.length, 2);
    for (const u of plan.unplaced) assert.equal(u.reason, NO_SLOT);
  }
});

test('must-visit: stale ids are ignored; a closed_permanently place is unplaced', () => {
  const gone = place({ id: 'gone-1', category: 'Nem', name: 'nem cũ', hours: 'Mở cả ngày', status: 'closed_permanently' });
  const [plan] = runMust(SCENARIOS.arriveAndLeave, ['nope', 'hp-15', 'gone-1', 'hp-15'], [...HP, gone]);
  assert.deepEqual(plan.mustVisit, { placed: 1, total: 2 });
  assert.deepEqual(plan.unplaced, [{ placeId: 'gone-1', reason: NOT_OPEN }]);
});

test('must-visit: a late-night must place leaves before the night break and the leaving-day rules hold', () => {
  const scenario = { startAt: at(11, 9, 30), endAt: at(12, 15), rest: { v: 3, checkOut: '12:00', breaks: defaultBreaks(at(11, 9, 30), at(12, 15)) } };
  const plans = runMust(scenario, ['hp-17', 'hp-13', 'hp-02']);
  assertInvariants('mustRules', scenario, plans);
  for (const plan of plans) {
    for (const id of ['hp-17', 'hp-13', 'hp-02']) assert.ok(ids(plan).includes(id), `${plan.id} misses ${id}`);
    const leaving = plan.days.find((d) => d.index === 1)?.stops ?? [];
    const lunchAt = leaving.findIndex((s) => s.slot === 'lunch');
    if (lunchAt >= 0) assert.equal(lunchAt, leaving.length - 1, `${plan.id}: stops after lunch on the leaving day`);
    for (const s of leaving) assert.ok(s.leaveAt <= at(12, 14, 30));
  }
});

test('must-visit: from (re-plan) excludes visited must places from the total', () => {
  const [plan] = generatePlans({ places: HP, startAt: at(11, 11), endAt: at(11, 23), rest: HOTEL, rng: mulberry32(1), mustVisitIds: ['hp-07', 'hp-13'], from: { placeId: 'hp-07', at: at(11, 12), visitedIds: [], usedKeysToday: ['Nước'] } });
  assert.deepEqual(plan.mustVisit, { placed: 1, total: 1 });
  assert.ok(ids(plan).includes('hp-13'));
});

test('must-visit fallback: a place open only outside the slots of its kinds takes another slot (after matching kinds)', () => {
  const morningSnack = place({ id: 'ms-1', category: 'Bánh bèo', name: 'bánh bèo sáng', hours: '06:00–10:00', lat: 20.86, lng: 106.68, kinds: ['snack'] });
  const scenario = SCENARIOS.arriveAndLeave;
  const plans = runMust(scenario, ['ms-1'], [...HP, morningSnack]);
  for (const plan of plans) {
    assertInvariants('fallback', scenario, [{ ...plan, days: plan.days.map((d) => ({ ...d, stops: d.stops.filter((s) => s.placeId !== 'ms-1') })), warningCount: plan.warningCount - (allStops(plan).find((s) => s.placeId === 'ms-1')?.warnings.length ?? 0) }]);
    const stop = allStops(plan).find((s) => s.placeId === 'ms-1');
    assert.ok(stop, `${plan.id}: not placed`);
    assert.equal(stop.mustVisit, true);
    assert.equal(stop.kind, 'snack');
    assert.ok(['breakfast', 'morning_drink'].includes(stop.slot), stop.slot);
    assert.ok(stop.arriveAt.getDate() === 12 && minuteOf(stop.arriveAt) >= 8 * 60 && minuteOf(stop.arriveAt) < 10 * 60, String(stop.arriveAt));
    assert.deepEqual(plan.unplaced, []);
  }
});

test('must-visit reasons respect the departure buffer: open only after Giờ về - 30 min -> not open', () => {
  const lateSnack = place({ id: 'ls-1', category: 'Khác', name: 'chè chiều', hours: '14:40–15:30', lat: 20.86, lng: 106.68, kinds: ['snack'] });
  const [plan] = runMust({ startAt: at(11, 18), endAt: at(12, 15), rest: HOTEL }, ['ls-1'], [...HP, lateSnack]);
  assert.deepEqual(plan.unplaced, [{ placeId: 'ls-1', reason: NOT_OPEN }]);
});

test('must-visit reasons respect the leaving day: open only after lunch on the leaving day -> not open', () => {
  const afternoon = place({ id: 'af-1', category: 'Khác', name: 'chè 14h', hours: '14:00–16:00', lat: 20.86, lng: 106.68, kinds: ['snack'] });
  const [plan] = runMust({ startAt: at(11, 18), endAt: at(12, 18), rest: HOTEL }, ['af-1'], [...HP, afternoon]);
  assert.deepEqual(plan.unplaced, [{ placeId: 'af-1', reason: NOT_OPEN }]);
});

// Reviewer cases on the demo data whose must-visit count varied with the seed.
const SEEDED = [
  // 4: the fifth would need the leaving day's afternoon, which is never used (nothing after lunch).
  [{ startAt: at(11, 9, 30), endAt: at(12, 15) }, ['hp-14', 'hp-10', 'hp-15', 'hp-17', 'hp-07'], 4],
  [{ startAt: at(11, 9, 30), endAt: at(12, 15) }, ['p-003', 'hp-14', 'hp-16', 'hp-06', 'p-001', 'hp-18', 'hp-01', 'hp-17', 'hp-20', 'hp-07'], 8],
  [{ startAt: at(11, 9, 30), endAt: at(12, 15) }, ['hp-12', 'hp-17', 'hp-14', 'p-002', 'hp-05', 'hp-03', 'p-003', 'hp-19'], 8],
  [{ startAt: at(11, 9, 30), endAt: at(11, 22) }, ['hp-13', 'hp-15', 'hp-01', 'hp-10', 'p-002', 'hp-09', 'hp-14', 'hp-06', 'hp-19', 'p-005'], 6],
];
test('must-visit count does not depend on the seed (pinned reviewer cases)', () => {
  for (const [{ startAt, endAt }, must, best] of SEEDED) {
    const rest = { v: 3, checkOut: '12:00', breaks: defaultBreaks(startAt, endAt) };
    const counts = [];
    for (let seed = 1; seed <= 12; seed++) counts.push(generatePlans({ places: HP, startAt, endAt, rest, mustVisitIds: must, rng: mulberry32(seed) })[0].mustVisit.placed);
    assert.ok(counts.every((c) => c === counts[0]) && counts[0] >= best, `${must.length} chosen: ${counts}`);
  }
});

test('first stop: a must place with warnings is not first when a warning-free candidate exists', () => {
  const unverified = place({ id: 'uv-1', category: 'Nước', name: 'trà chưa xác minh', hours: 'Mở cả ngày', lat: 20.8601, lng: 106.6864, kinds: ['drink'], status: 'unverified' });
  for (const plan of runMust({ startAt: at(11, 9, 30), endAt: at(12, 15), rest: HOTEL }, ['uv-1'], [...HP, unverified])) {
    assert.deepEqual(allStops(plan)[0].warnings, [], plan.id);
    assert.ok(allStops(plan).some((s) => s.placeId === 'uv-1'));
  }
});
