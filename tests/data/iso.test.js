import test from 'node:test';
import assert from 'node:assert/strict';
import { toIsoVn } from '../../trip/js/data/iso.js';

test('toIsoVn formats with +07:00 regardless of host zone', () => {
  assert.equal(toIsoVn(new Date('2026-12-09T01:30:00Z')), '2026-12-09T08:30:00+07:00');
  assert.equal(toIsoVn(new Date('2026-12-09T20:00:00Z')), '2026-12-10T03:00:00+07:00');
});
test('toIsoVn rejects invalid input', () => {
  assert.throws(() => toIsoVn(new Date('x')), TypeError);
  assert.throws(() => toIsoVn('2026-01-01'), TypeError);
});
