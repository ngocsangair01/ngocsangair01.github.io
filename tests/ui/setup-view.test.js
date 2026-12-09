import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSetup } from '../../trip/js/ui/setup-view.js';

const setup = (startAt, endAt, over = {}) => ({
  startAt,
  endAt,
  lunch: { on: false, start: '12:00', end: '14:00' },
  night: { on: false, start: '23:00', end: '07:00' },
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
  const noLunch = setup('2026-12-09T10:00', '2026-12-09T20:00', { lunch: { on: true, start: '', end: '14:00' } });
  assert.equal(validateSetup(noLunch), 'Hãy chọn giờ nghỉ');
});
