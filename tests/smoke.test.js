import { test } from 'node:test';
import assert from 'node:assert/strict';

test('timezone is Asia/Ho_Chi_Minh', () => {
  assert.equal(process.env.TZ, 'Asia/Ho_Chi_Minh');
  assert.equal(new Date('2026-12-12T08:00:00+07:00').getHours(), 8);
});
