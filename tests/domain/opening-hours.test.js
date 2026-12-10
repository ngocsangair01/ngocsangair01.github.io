import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { parseHours, isOpenAt, minutesUntilClose, nextOpenAt } from '../../trip/js/domain/opening-hours.js';
import * as config from '../../trip/js/domain/config.js';

// 2026-12-11 is a Friday, 2026-12-12 a Saturday.
const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);

test('config exports the agreed constants', () => {
  const { SLOTS, ...rest } = config;
  assert.deepEqual(rest, {
    NEAR_CLOSE_MIN: 30, TRAVEL_BUFFER_MIN: 10, SPEED_KMH: 20,
    ROAD_FACTOR: 1.3, DEFAULT_STAY_MIN: 60, NO_COORDS_TRAVEL_MIN: 20,
    DAY_BOUNDARY: '05:00', MAX_PLANS: 5, CANDIDATES: 20,
    UNKNOWN_HOURS_FROM_MIN: 420, UNKNOWN_HOURS_TO_MIN: 1320, MIN_TRIP_MIN: 30,
    // v2 day rhythm (spec 2026-12-10)
    KINDS: ['breakfast', 'meal', 'snack', 'drink', 'fun', 'late'],
    FILLING_KINDS: ['breakfast', 'meal', 'late'],
    DEFAULT_STAY_BY_KIND: { breakfast: 45, meal: 60, snack: 30, drink: 90, fun: 120, late: 45 },
    MEAL_GAP_MIN: 120,
    // Rest schedule (spec update "Lịch nghỉ"): per-night defaults and checkout.
    DEFAULT_BREAKS: { lunch: { start: '14:00', end: '17:00' }, night: { start: '23:00', end: '08:00' } },
    DEFAULT_CHECKOUT: '12:00',
    DEFAULT_WAKE: '08:00',
    SLOT_MIN_WINDOW_MIN: 45,
    KIND_RANK_STEP: 15, FILL_BONUS: 90, MAIN_SKIP_COST: 300,
    DEPART_BUFFER_MIN: 30, ARRIVAL_MEAL_FROM: '08:30',
  });
  assert.deepEqual(SLOTS.map((s) => [s.code, s.label, s.from, s.to, s.kinds.join('/')]), [
    ['breakfast', 'Ăn sáng', '07:00', '10:00', 'breakfast/meal'],
    ['morning_drink', 'Cà phê sáng', '07:00', '11:30', 'drink'],
    ['lunch', 'Bữa trưa', '10:30', '13:30', 'meal'],
    ['afternoon', 'Ăn vặt / uống chiều', '12:00', '15:30', 'snack/drink'],
    ['dinner', 'Bữa tối', '17:00', '20:00', 'meal'],
    ['fun', 'Đi chơi', '19:00', '22:00', 'fun/drink/snack'],
    ['late', 'Ăn đêm', '21:00', '24:30', 'late/snack'],
  ]);
});

test('single interval applies to every day', () => {
  const h = parseHours('06:30–22:00');
  assert.equal(h.kind, 'weekly');
  assert.deepEqual(h.days, Array(7).fill([[390, 1320]]));
});

test('two intervals per day', () => {
  const h = parseHours('07:30–13:30 & 16:00–22:00');
  assert.ok(h.days.every((d) => d.length === 2));
  assert.deepEqual(h.days[3], [[450, 810], [960, 1320]]);
});

test('overnight interval', () => {
  const h = parseHours('14:00–03:00');
  assert.deepEqual(h.days[0], [[840, 1620]]);
  assert.equal(isOpenAt(h, at(12, 1)), true);   // Sat 01:00 (Fri spill-over)
  assert.equal(isOpenAt(h, at(12, 3, 1)), false);
  assert.equal(isOpenAt(h, at(11, 13, 59)), false);
  assert.equal(isOpenAt(h, at(11, 14)), true);
});

test('half-open interval: open time in, close time out', () => {
  const h = parseHours('09:00–22:00');
  assert.equal(isOpenAt(h, at(11, 9)), true);
  assert.equal(isOpenAt(h, at(11, 22)), false);
});

test('always open', () => {
  const a = parseHours('Mở cả ngày');
  assert.deepEqual(a, { kind: 'always' });
  assert.deepEqual(parseHours('Vin Vũ Yên: Mở cả ngày (các khu vui chơi theo giờ riêng)'), { kind: 'always' });
  assert.equal(isOpenAt(a, at(11, 3)), true);
  assert.equal(minutesUntilClose(a, at(11, 3)), null);
  const d = at(11, 3);
  assert.equal(nextOpenAt(a, d).getTime(), d.getTime());
});

test('unknown strings', () => {
  for (const raw of ['Google Maps không có giờ', 'Không tìm thấy trên Google Maps', '', undefined]) {
    const h = parseHours(raw);
    assert.equal(h.kind, 'unknown');
    assert.equal(isOpenAt(h, at(11, 12)), null);
    assert.equal(minutesUntilClose(h, at(11, 12)), null);
    assert.equal(nextOpenAt(h, at(11, 12)), null);
  }
});

test('day override rule', () => {
  const h = parseHours('06:00–13:00 & 16:30–21:00; T6: 06:00–21:00');
  assert.deepEqual(h.days[5], [[360, 1260]]);
  assert.equal(h.days[1].length, 2);
});

test('day range with ASCII hyphen', () => {
  const h = parseHours('T2-T6: 08:00-17:00');
  for (const i of [1, 2, 3, 4, 5]) assert.deepEqual(h.days[i], [[480, 1020]]);
  assert.deepEqual(h.days[0], []);
  assert.deepEqual(h.days[6], []);
  assert.equal(isOpenAt(h, at(12, 10)), false); // Saturday
});

test('CN prefix maps to day 0', () => {
  const h = parseHours('CN: 08:00-12:00');
  assert.deepEqual(h.days[0], [[480, 720]]);
  assert.deepEqual(h.days[1], []);
});

test('unparseable text is unknown and warns once', () => {
  const warn = mock.method(console, 'warn', () => {});
  try {
    assert.equal(parseHours('abc').kind, 'unknown');
    assert.equal(warn.mock.callCount(), 1);
  } finally {
    warn.mock.restore();
  }
});

test('minutesUntilClose', () => {
  const h = parseHours('09:00–22:00');
  assert.equal(minutesUntilClose(h, at(11, 21, 40)), 20);
  assert.equal(minutesUntilClose(h, at(11, 23)), 0);
  const night = parseHours('14:00–03:00');
  assert.equal(minutesUntilClose(night, at(11, 23)), 240);
  assert.equal(minutesUntilClose(night, at(12, 1)), 120);
});

test('minutesUntilClose chains contiguous intervals across midnight', () => {
  const h = parseHours('20:00–24:00; T7: 00:00–02:00');
  // Fri 23:00 -> Fri closes 24:00, Sat opens 00:00 and runs to 02:00
  assert.equal(minutesUntilClose(h, at(11, 23)), 180);
});

test('nextOpenAt', () => {
  const h = parseHours('17:00–03:00');
  assert.equal(nextOpenAt(h, at(11, 4)).getTime(), at(11, 17).getTime());
  assert.equal(nextOpenAt(h, at(11, 18)).getTime(), at(11, 18).getTime());
  const weekdays = parseHours('T2-T6: 08:00-17:00');
  assert.equal(nextOpenAt(weekdays, at(11, 18)).getTime(), new Date(2026, 11, 14, 8).getTime()); // Mon
  assert.equal(nextOpenAt({ kind: 'weekly', days: Array(7).fill([]) }, at(11, 18)), null);
});
