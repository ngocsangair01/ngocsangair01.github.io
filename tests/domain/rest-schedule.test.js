import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nightsBetween, defaultBreaks, applyEdits, scheduleOf, breakIntervals, breakKey } from '../../trip/js/domain/rest-schedule.js';

const at = (day, h, m = 0) => new Date(2026, 11, day, h, m);
const rows = (list) => list.map((b) => `${b.kind}:${b.date}:${b.on ? 'on' : 'off'}:${b.start}-${b.end}`);

test('0 / 1 / 2 nights give 0 / 2 / 4 break rows with the right dates (no lunch on the leaving day)', () => {
  assert.equal(nightsBetween(at(11, 8), at(11, 22)), 0);
  assert.deepEqual(defaultBreaks(at(11, 8), at(11, 22)), []);
  assert.deepEqual(rows(defaultBreaks(at(11, 9, 30), at(12, 15))), [
    'lunch:2026-12-11:on:14:00-17:00',
    'night:2026-12-11:on:23:00-08:00',
  ]);
  assert.equal(nightsBetween(at(11, 9, 30), at(13, 15)), 2);
  assert.deepEqual(rows(defaultBreaks(at(11, 9, 30), at(13, 15))), [
    'lunch:2026-12-11:on:14:00-17:00',
    'night:2026-12-11:on:23:00-08:00',
    'lunch:2026-12-12:on:14:00-17:00',
    'night:2026-12-12:on:23:00-08:00',
  ]);
  // Calendar nights: arriving 23:00, leaving 01:00 next day is one night.
  assert.equal(nightsBetween(at(11, 23), at(12, 1)), 1);
});

test('applyEdits keeps user-edited rows by key when the dates change', () => {
  const edits = { [breakKey('lunch', '2026-12-12')]: { on: false, start: '13:00', end: '16:00' }, 'night:2026-12-20': { on: false, start: '22:00', end: '07:00' } };
  const out = applyEdits(defaultBreaks(at(11, 9), at(13, 15)), edits);
  assert.deepEqual(rows(out), [
    'lunch:2026-12-11:on:14:00-17:00',
    'night:2026-12-11:on:23:00-08:00',
    'lunch:2026-12-12:off:13:00-16:00',
    'night:2026-12-12:on:23:00-08:00',
  ]);
  // Shift the trip one day later: the 12/12 edit still applies (now the arrival day).
  assert.deepEqual(rows(applyEdits(defaultBreaks(at(12, 9), at(13, 15)), edits)), ['lunch:2026-12-12:off:13:00-16:00', 'night:2026-12-12:on:23:00-08:00']);
});

test('scheduleOf: v3 is kept, invalid rows dropped', () => {
  const v3 = { v: 3, checkOut: '11:00', breaks: [
    { kind: 'lunch', date: '2026-12-11', on: false, start: '14:00', end: '17:00' },
    { kind: 'night', date: '2026-12-11', on: true, start: '00:30', end: '09:00' },
    { kind: 'nap', date: '2026-12-11', on: true, start: '10:00', end: '11:00' },
    { kind: 'lunch', date: 'x', on: true, start: '14:00', end: '17:00' },
  ] };
  const s = scheduleOf(v3, at(11, 9), at(12, 15));
  assert.equal(s.checkOut, '11:00');
  assert.deepEqual(rows(s.breaks), ['lunch:2026-12-11:off:14:00-17:00', 'night:2026-12-11:on:00:30-09:00']);
});

test('scheduleOf: v2 maps check-in to the lunch start and wake-up to the night end', () => {
  const s = scheduleOf({ v: 2, checkIn: '13:00', checkOut: '11:30', wake: '09:00' }, at(11, 9, 30), at(13, 15));
  assert.equal(s.checkOut, '11:30');
  assert.deepEqual(rows(s.breaks), [
    'lunch:2026-12-11:on:13:00-17:00',
    'night:2026-12-11:on:23:00-09:00',
    'lunch:2026-12-12:on:13:00-17:00',
    'night:2026-12-12:on:23:00-09:00',
  ]);
});

test('scheduleOf: v1 daily windows become per-night breaks with the v1 times; missing ones are off; no checkout', () => {
  const s = scheduleOf({ lunch: { start: '12:00', end: '14:00' }, night: { start: '23:30', end: '07:00' } }, at(11, 10), at(12, 20));
  assert.equal(s.checkOut, null);
  assert.deepEqual(rows(s.breaks), ['lunch:2026-12-11:on:12:00-14:00', 'night:2026-12-11:on:23:30-07:00']);
  const noNight = scheduleOf({ lunch: { start: '12:00', end: '14:00' } }, at(11, 10), at(12, 20));
  assert.deepEqual(rows(noNight.breaks), ['lunch:2026-12-11:on:12:00-14:00', 'night:2026-12-11:off:23:00-08:00']);
  assert.deepEqual(scheduleOf({}, at(11, 10), at(13, 20)), { checkOut: null, breaks: [] });
  assert.deepEqual(scheduleOf(null, at(11, 10), at(13, 20)), { checkOut: null, breaks: [] });
});

const spans = (list) => list.map((b) => `${b.kind}@${b.from.getDate()} ${b.from.toTimeString().slice(0, 5)}-${b.to.getDate()} ${b.to.toTimeString().slice(0, 5)}`);

test('breakIntervals: arrival clips the first lunch; arriving after it drops it; off rows are ignored', () => {
  const s = (start) => ({ checkOut: '12:00', breaks: defaultBreaks(start, at(12, 15)) });
  assert.deepEqual(spans(breakIntervals(s(at(11, 15)), at(11, 15), at(12, 15))), ['lunch@11 15:00-11 17:00', 'night@11 23:00-12 08:00']);
  assert.deepEqual(spans(breakIntervals(s(at(11, 18)), at(11, 18), at(12, 15))), ['night@11 23:00-12 08:00']);
  const off = { checkOut: '12:00', breaks: applyEdits(defaultBreaks(at(11, 9), at(12, 15)), { 'lunch:2026-12-11': { on: false, start: '14:00', end: '17:00' } }) };
  assert.deepEqual(spans(breakIntervals(off, at(11, 9), at(12, 15))), ['night@11 23:00-12 08:00']);
});

test('breakIntervals: a night starting after midnight belongs to the next calendar day', () => {
  const s = { checkOut: '12:00', breaks: [{ kind: 'night', date: '2026-12-11', on: true, start: '00:30', end: '09:00' }] };
  assert.deepEqual(spans(breakIntervals(s, at(11, 9), at(12, 15))), ['night@12 00:30-12 09:00']);
});
