import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSetup, toPlanInput, loadSetup } from '../../trip/js/ui/setup-view.js';

const setup = (startAt, endAt, over = {}) => ({
  startAt,
  endAt,
  hotel: { checkIn: '14:00', checkOut: '12:00', wake: '08:00' },
  ...over,
});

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

test('validateSetup requires the three hotel times', () => {
  for (const key of ['checkIn', 'checkOut', 'wake']) {
    const s = setup('2026-12-09T10:00', '2026-12-10T15:00');
    s.hotel = { ...s.hotel, [key]: '' };
    assert.equal(validateSetup(s), 'Hãy chọn giờ nhận/trả phòng và giờ thức dậy', key);
  }
});

test('toPlanInput gives the v2 hotel rest', () => {
  const { startAt, endAt, rest } = toPlanInput(setup('2026-12-09T09:30', '2026-12-10T15:00'));
  assert.deepEqual(startAt, new Date(2026, 11, 9, 9, 30));
  assert.deepEqual(endAt, new Date(2026, 11, 10, 15, 0));
  assert.deepEqual(rest, { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '08:00' });
});

const memory = (entries = {}) => {
  const m = new Map(Object.entries(entries));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('loadSetup defaults the hotel times and ignores a saved v1 lunch/night setup', () => {
  const v1 = { startAt: '2026-12-09T10:00', endAt: '2026-12-09T22:00', lunch: { on: true, start: '12:00', end: '14:00' }, night: { on: false, start: '23:00', end: '07:00' }, seed: 7 };
  const s = loadSetup(memory({ 'trip.setup.v1': JSON.stringify(v1) }));
  assert.equal(s.startAt, v1.startAt);
  assert.equal(s.seed, 7);
  assert.deepEqual(s.hotel, { checkIn: '14:00', checkOut: '12:00', wake: '08:00' });
  assert.deepEqual(toPlanInput(s).rest, { v: 2, checkIn: '14:00', checkOut: '12:00', wake: '08:00' });
  const saved = loadSetup(memory({ 'trip.setup.v1': JSON.stringify({ ...v1, hotel: { wake: '09:00' } }) }));
  assert.deepEqual(saved.hotel, { checkIn: '14:00', checkOut: '12:00', wake: '09:00' });
});
