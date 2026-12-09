import test from 'node:test';
import assert from 'node:assert/strict';
import { getToken, setToken, useTokenStorage } from '../../trip/js/data/token.js';
import { memoryStorage, throwingStorage } from './helpers.js';

test('token round-trips through trip.token', () => {
  const s = memoryStorage();
  useTokenStorage(s);
  assert.equal(getToken(), '');
  setToken('abc');
  assert.equal(getToken(), 'abc');
  assert.equal(s.getItem('trip.token'), 'abc');
  setToken('');
  assert.equal(getToken(), '');
});

test('token works with throwing storage', () => {
  useTokenStorage(throwingStorage());
  setToken('abc');
  assert.equal(getToken(), 'abc');
});
