import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSetup, toPlanInput, loadSetup, breakRows, withRowEdit } from '../../trip/js/ui/setup-view.js';

const setup = (startAt, endAt, over = {}) => ({ startAt, endAt, checkOut: '12:00', breakEdits: {}, ...over });
const rows = (list) => list.map((b) => `${b.kind}:${b.date}:${b.on ? 'on' : 'off'}:${b.start}-${b.end}`);

test('validateSetup accepts a range of at least 30 minutes', () => {
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-09T10:30')), null);
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-10T10:00')), null);
});

test('validateSetup rejects a range shorter than 30 minutes', () => {
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-09T10:29')), 'Khoảng thời gian quá ngắn');
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-09T10:01')), 'Khoảng thời gian quá ngắn');
});

test('validateSetup keeps the existing messages', () => {
  assert.equal(validateSetup(setup('', '2026-12-09T10:00')), 'Hãy chọn thời gian bắt đầu và kết thúc');
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-09T10:00')), 'Thời gian kết thúc phải sau thời gian bắt đầu');
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-09T09:00')), 'Thời gian kết thúc phải sau thời gian bắt đầu');
});

test('validateSetup: an active break needs both times; checkout is needed when there is a night', () => {
  const s = setup('2026-12-09T10:00', '2026-12-10T15:00', { breakEdits: { 'lunch:2026-12-09': { on: true, start: '', end: '17:00' } } });
  assert.equal(validateSetup(s), 'Hãy chọn giờ nghỉ');
  s.breakEdits['lunch:2026-12-09'].on = false; // an off break may be left empty
  assert.equal(validateSetup(s), null);
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-10T15:00', { checkOut: '' })), 'Hãy chọn giờ trả phòng');
  assert.equal(validateSetup(setup('2026-12-09T10:00', '2026-12-09T15:00', { checkOut: '' })), null); // 0 nights
});

test('breakRows: 0 / 1 / 2 nights give 0 / 2 / 4 rows with the right dates', () => {
  assert.deepEqual(breakRows(setup('2026-12-09T09:00', '2026-12-09T22:00')), []);
  assert.deepEqual(rows(breakRows(setup('2026-12-09T09:30', '2026-12-10T15:00'))), ['lunch:2026-12-09:on:14:00-17:00', 'night:2026-12-09:on:23:00-08:00']);
  assert.deepEqual(rows(breakRows(setup('2026-12-09T09:30', '2026-12-11T15:00'))).map((r) => r.slice(0, 16)), ['lunch:2026-12-09', 'night:2026-12-09', 'lunch:2026-12-10', 'night:2026-12-10']);
});

test('edited rows are kept by key when Giờ đến / Giờ về change', () => {
  let s = setup('2026-12-09T09:30', '2026-12-11T15:00');
  s = withRowEdit(s, { kind: 'lunch', date: '2026-12-10', on: false, start: '14:00', end: '17:00' });
  s = withRowEdit(s, { kind: 'night', date: '2026-12-10', on: true, start: '00:30', end: '09:00' });
  assert.deepEqual(rows(breakRows(s)).slice(2), ['lunch:2026-12-10:off:14:00-17:00', 'night:2026-12-10:on:00:30-09:00']);
  // One day shorter, then one day longer: the 10/12 rows come back as edited.
  const shorter = { ...s, endAt: '2026-12-10T15:00' };
  assert.deepEqual(rows(breakRows(shorter)), ['lunch:2026-12-09:on:14:00-17:00', 'night:2026-12-09:on:23:00-08:00']);
  const moved = { ...s, startAt: '2026-12-10T08:00', endAt: '2026-12-12T15:00' };
  assert.deepEqual(rows(breakRows(moved)).slice(0, 2), ['lunch:2026-12-10:off:14:00-17:00', 'night:2026-12-10:on:00:30-09:00']);
});

test('toPlanInput gives the v3 rest schedule', () => {
  const s = withRowEdit(setup('2026-12-09T09:30', '2026-12-10T15:00', { checkOut: '11:00' }), { kind: 'lunch', date: '2026-12-09', on: false, start: '14:00', end: '17:00' });
  const { startAt, endAt, rest } = toPlanInput(s);
  assert.deepEqual(startAt, new Date(2026, 11, 9, 9, 30));
  assert.deepEqual(endAt, new Date(2026, 11, 10, 15, 0));
  assert.deepEqual(rest, {
    v: 3,
    checkOut: '11:00',
    breaks: [
      { kind: 'lunch', date: '2026-12-09', on: false, start: '14:00', end: '17:00' },
      { kind: 'night', date: '2026-12-09', on: true, start: '23:00', end: '08:00' },
    ],
  });
  assert.deepEqual(toPlanInput(setup('2026-12-09T09:30', '2026-12-09T22:00')).rest, { v: 3, checkOut: '12:00', breaks: [] });
});

const memory = (entries = {}) => {
  const m = new Map(Object.entries(entries));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const saved = (obj) => memory({ 'trip.setup.v1': JSON.stringify(obj) });

test('loadSetup: defaults for a fresh setup', () => {
  const s = loadSetup(memory());
  assert.equal(s.checkOut, '12:00');
  assert.deepEqual(s.breakEdits, {});
});

test('loadSetup migrates a saved v2 hotel setup (check-in -> lunch start, wake -> night end, checkout)', () => {
  const s = loadSetup(saved({ startAt: '2026-12-09T09:30', endAt: '2026-12-11T15:00', hotel: { checkIn: '13:00', checkOut: '11:00', wake: '09:00' }, seed: 7 }));
  assert.equal(s.seed, 7);
  assert.equal(s.checkOut, '11:00');
  assert.equal(s.hotel, undefined);
  assert.deepEqual(rows(breakRows(s)), [
    'lunch:2026-12-09:on:13:00-17:00',
    'night:2026-12-09:on:23:00-09:00',
    'lunch:2026-12-10:on:13:00-17:00',
    'night:2026-12-10:on:23:00-09:00',
  ]);
});

test('loadSetup migrates a saved v1 lunch/night setup (on flags and times)', () => {
  const s = loadSetup(saved({
    startAt: '2026-12-09T10:00',
    endAt: '2026-12-10T22:00',
    lunch: { on: true, start: '12:00', end: '13:30' },
    night: { on: false, start: '23:00', end: '07:00' },
  }));
  assert.equal(s.lunch, undefined);
  assert.equal(s.checkOut, '12:00');
  assert.deepEqual(rows(breakRows(s)), ['lunch:2026-12-09:on:12:00-13:30', 'night:2026-12-09:off:23:00-07:00']);
});

test('loadSetup keeps a saved v3 setup and drops malformed edits', () => {
  const s = loadSetup(saved({ startAt: '2026-12-09T10:00', endAt: '2026-12-10T22:00', checkOut: '10:30', breakEdits: { 'lunch:2026-12-09': { on: false, start: '14:00', end: '17:00' }, junk: 5 } }));
  assert.equal(s.checkOut, '10:30');
  assert.deepEqual(Object.keys(s.breakEdits), ['lunch:2026-12-09']);
});

test('validateSetup rejects an active lunch break whose end is not after its start', () => {
  const s = setup('2026-12-09T10:00', '2026-12-10T15:00', { breakEdits: { 'lunch:2026-12-09': { on: true, start: '17:00', end: '14:00' } } });
  assert.equal(validateSetup(s), 'Giờ kết thúc nghỉ trưa phải sau giờ bắt đầu');
  s.breakEdits['lunch:2026-12-09'].on = false;
  assert.equal(validateSetup(s), null);
});

test('mustVisit: loadSetup keeps a string array, toPlanInput stores it in rest.mustVisit', () => {
  const s = loadSetup(saved({ startAt: '2026-12-09T10:00', endAt: '2026-12-10T22:00', mustVisit: ['a', 3, 'b', 'a'] }));
  assert.deepEqual(s.mustVisit, ['a', 'b']);
  assert.deepEqual(loadSetup(memory()).mustVisit, []);
  assert.deepEqual(toPlanInput({ ...s }).rest.mustVisit, ['a', 'b']);
  assert.equal('mustVisit' in toPlanInput({ ...s, mustVisit: [] }).rest, false);
});
