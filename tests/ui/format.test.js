import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtTime, fmtHours, fmtMoney, fmtUntilClose, warningBadge, mapHref, idleMinutes, restsDuring, dayChains, warningCounts } from '../../trip/js/ui/format.js';

const at = (iso) => new Date(iso);
// 2026-12-09 is a Wednesday (getDay() === 3).
const WED = at('2026-12-09T10:00:00+07:00');

test('fmtTime pads hours and minutes', () => {
  assert.equal(fmtTime(at('2026-12-09T08:05:00+07:00')), '08:05');
  assert.equal(fmtTime(at('2026-12-09T23:40:00+07:00')), '23:40');
});

test('fmtMoney uses k below a million and tr with a comma above', () => {
  assert.equal(fmtMoney(120000), '120k');
  assert.equal(fmtMoney(1500000), '1,5tr');
  assert.equal(fmtMoney(2000000), '2tr');
  assert.equal(fmtMoney(45500), '46k');
  assert.equal(fmtMoney(0), '0k');
});

test('fmtHours: unknown, always, weekly intervals for the given day', () => {
  assert.equal(fmtHours({ kind: 'unknown' }), 'Chưa rõ giờ');
  assert.equal(fmtHours({ kind: 'always' }), 'Mở cả ngày');
  const days = Array.from({ length: 7 }, () => []);
  days[3] = [[450, 810], [960, 1320]];
  assert.equal(fmtHours({ kind: 'weekly', days }, WED), '07:30–13:30 & 16:00–22:00');
});

test('fmtHours: overnight close wraps past midnight; closed day says so', () => {
  const days = Array.from({ length: 7 }, () => [[840, 1620]]);
  assert.equal(fmtHours({ kind: 'weekly', days }, WED), '14:00–03:00');
  days[3] = [];
  assert.equal(fmtHours({ kind: 'weekly', days }, WED), 'Nghỉ hôm nay');
});

test('fmtHours: shows yesterday\'s overnight interval while still inside it', () => {
  const days = Array.from({ length: 7 }, () => []);
  days[2] = [[840, 1620]]; // Tuesday 14:00-03:00
  assert.equal(fmtHours({ kind: 'weekly', days }, at('2026-12-09T01:00:00+07:00')), '14:00–03:00'); // Wed 01:00
  assert.equal(fmtHours({ kind: 'weekly', days }, at('2026-12-09T03:30:00+07:00')), 'Nghỉ hôm nay');
  const tue = at('2026-12-08T01:00:00+07:00'); // Tue 01:00, every day 14:00-03:00
  const every = Array.from({ length: 7 }, () => [[840, 1620]]);
  assert.equal(fmtHours({ kind: 'weekly', days: every }, tue), '14:00–03:00');
  const split = Array.from({ length: 7 }, () => []);
  split[2] = [[840, 1620]];
  split[3] = [[600, 720]];
  assert.equal(fmtHours({ kind: 'weekly', days: split }, at('2026-12-09T01:00:00+07:00')), '14:00–03:00');
  assert.equal(fmtHours({ kind: 'weekly', days: split }, at('2026-12-09T09:00:00+07:00')), '10:00–12:00');
});

test('warningCounts: orange counts only near_close and closes_during, other counts the rest', () => {
  const plan = { days: [
    { index: 0, stops: [{ warnings: ['near_close', 'unknown_hours'] }, { warnings: [] }] },
    { index: 1, stops: [{ warnings: ['closes_during', 'unverified', 'no_coords'] }] },
  ] };
  assert.deepEqual(warningCounts(plan), { orange: 2, other: 3 });
  assert.deepEqual(warningCounts({ days: [] }), { orange: 0, other: 0 });
});

test('warningBadge maps every planner warning code', () => {
  assert.deepEqual(warningBadge('near_close'), { icon: '🟠', text: 'Sắp đóng' });
  assert.deepEqual(warningBadge('closes_during'), { icon: '🔴', text: 'Đóng khi đang ở' });
  assert.deepEqual(warningBadge('unknown_hours'), { icon: '⚪', text: 'Chưa rõ giờ' });
  assert.deepEqual(warningBadge('unverified'), { icon: '⚪', text: 'Chưa chắc đúng quán' });
  assert.deepEqual(warningBadge('no_coords'), { icon: '⚪', text: 'Không có vị trí' });
});

test('mapHref keeps http(s) sheet links and falls back to a search URL', () => {
  const url = 'https://www.google.com/maps/place/x/@20.86,106.68,17z';
  assert.equal(mapHref({ mapUrl: url, address: 'a' }), url);
  const fallback = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('46/48 Lạch Tray, Hải Phòng');
  assert.equal(mapHref({ mapUrl: null, address: '46/48 Lạch Tray' }), fallback);
  assert.equal(mapHref({ mapUrl: 'javascript:alert(1)', address: '46/48 Lạch Tray' }), fallback);
});

test('idleMinutes = arrive - previous leave - travel, never negative', () => {
  const prev = { leaveAt: at('2026-12-09T09:00:00+07:00') };
  assert.equal(idleMinutes(prev, { arriveAt: at('2026-12-09T10:00:00+07:00'), travelMin: 15, waitMin: 0 }), 45);
  assert.equal(idleMinutes(prev, { arriveAt: at('2026-12-09T09:10:00+07:00'), travelMin: 15, waitMin: 0 }), 0);
});

const LUNCH = { start: '12:00', end: '14:00' };
const NIGHT = { start: '23:00', end: '07:00' };

test('idleMinutes subtracts the lunch rest inside the gap (R17)', () => {
  // 11:00 -> 14:10 with 10 min travel: 180 min gap covering the whole 12:00–14:00 lunch -> 60.
  const prev = { leaveAt: at('2026-12-09T11:00:00+07:00') };
  const stop = { arriveAt: at('2026-12-09T14:10:00+07:00'), travelMin: 10 };
  assert.equal(idleMinutes(prev, stop, { lunch: LUNCH }), 60);
  assert.deepEqual(restsDuring(prev, stop, { lunch: LUNCH }), ['lunch']);
  // Partial overlap: 10:00 -> 12:40, travel 10 -> gap 10:00–12:30 = 150, lunch part 30 -> 120.
  const partial = { arriveAt: at('2026-12-09T12:40:00+07:00'), travelMin: 10 };
  assert.equal(idleMinutes({ leaveAt: at('2026-12-09T10:00:00+07:00') }, partial, { lunch: LUNCH }), 120);
});

test('idleMinutes subtracts a night rest that crosses midnight', () => {
  const prev = { leaveAt: at('2026-12-09T22:00:00+07:00') };
  const stop = { arriveAt: at('2026-12-10T07:40:00+07:00'), travelMin: 10 };
  // gap 22:00–07:30 = 570 min, night 23:00–07:00 = 480 -> 90.
  assert.equal(idleMinutes(prev, stop, { lunch: LUNCH, night: NIGHT }), 90);
  assert.deepEqual(restsDuring(prev, stop, { lunch: LUNCH, night: NIGHT }), ['night']);
});

test('no rest windows: idle unchanged and no rest rows', () => {
  const prev = { leaveAt: at('2026-12-09T10:50:00+07:00') };
  const stop = { arriveAt: at('2026-12-09T14:00:00+07:00'), travelMin: 10 };
  assert.equal(idleMinutes(prev, stop, {}), 180);
  assert.deepEqual(restsDuring(prev, stop, {}), []);
  assert.deepEqual(restsDuring(prev, stop, { lunch: null, night: null }), []);
});

test('dayChains lists diversity labels and stop counts per trip day', () => {
  const byId = new Map([
    ['a', { diversityLabel: 'Bánh mì' }],
    ['b', { diversityLabel: 'bánh cuốn' }],
    ['c', { diversityLabel: 'Bánh đa' }],
  ]);
  const plan = { days: [{ index: 0, stops: [{ placeId: 'a' }, { placeId: 'b' }] }, { index: 2, stops: [{ placeId: 'c' }] }] };
  assert.deepEqual(dayChains(plan, byId), [
    { day: 1, chain: 'Bánh mì → bánh cuốn', count: 2 },
    { day: 3, chain: 'Bánh đa', count: 1 },
  ]);
});

test('fmtUntilClose shows hours and minutes left, dropping zero parts', () => {
  assert.equal(fmtUntilClose(190), 'còn 3h 10p');
  assert.equal(fmtUntilClose(180), 'còn 3h');
  assert.equal(fmtUntilClose(45), 'còn 45p');
  assert.equal(fmtUntilClose(0), 'còn 0p');
});

test('placeEmoji maps categories, fun kind wins, unknown falls back', async () => {
  const { placeEmoji } = await import('../../trip/js/ui/format.js');
  assert.equal(placeEmoji({ category: 'Bánh mì' }), '🥖');
  assert.equal(placeEmoji({ category: 'bún' }), '🍜');
  assert.equal(placeEmoji({ category: 'Bánh đa' }), '🦀');
  assert.equal(placeEmoji({ category: 'Nem' }), '🥢');
  assert.equal(placeEmoji({ category: 'Bánh bèo' }), '🍡');
  assert.equal(placeEmoji({ category: 'Nước' }), '🧋');
  assert.equal(placeEmoji({ category: 'Khác' }), '🍢');
  assert.equal(placeEmoji({ category: 'Lạ' }), '🍢');
  assert.equal(placeEmoji(undefined), '🍢');
  assert.equal(placeEmoji({ category: 'Khác' }, 'fun'), '🎆');
  assert.equal(placeEmoji({ category: 'Khác', kinds: ['fun', 'drink'] }), '🎆');
  assert.equal(placeEmoji({ category: 'Khác', kinds: ['fun', 'drink'] }, 'drink'), '🍢');
});

test('fmtDayDate gives the Vietnamese weekday and day/month', async () => {
  const { fmtDayDate } = await import('../../trip/js/ui/format.js');
  assert.equal(fmtDayDate(at('2026-12-11T09:30:00+07:00')), 'T6 11/12');
  assert.equal(fmtDayDate(at('2026-12-13T09:30:00+07:00')), 'CN 13/12');
});

test('planDaySummaries: emojis by stop kind, stop count, travel minutes', async () => {
  const { planDaySummaries } = await import('../../trip/js/ui/format.js');
  const byId = new Map([
    ['a', { category: 'Bánh mì' }],
    ['b', { category: 'Khác' }],
    ['c', { category: 'Nước' }],
  ]);
  const plan = { days: [
    { index: 0, stops: [{ placeId: 'a', travelMin: 0 }, { placeId: 'b', kind: 'fun', travelMin: 12 }] },
    { index: 1, stops: [{ placeId: 'c', travelMin: 7 }, { placeId: 'x', travelMin: 3 }] },
  ] };
  assert.deepEqual(planDaySummaries(plan, byId), [
    { day: 1, emojis: '🥖 🎆', count: 2, travelMin: 12 },
    { day: 2, emojis: '🧋 🍢', count: 2, travelMin: 10 },
  ]);
});
