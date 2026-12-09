import test from 'node:test';
import assert from 'node:assert/strict';
import { getToken, setToken, useTokenStorage, ensureToken } from '../../trip/js/data/token.js';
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

test('ensureToken: demo and a stored token pass without asking; otherwise the ask decides', async () => {
  useTokenStorage(memoryStorage());
  let asked = 0;
  const ask = async () => { asked++; return false; };
  assert.equal(await ensureToken({ demo: true, ask }), true);
  assert.equal(asked, 0);
  assert.equal(await ensureToken({ demo: false, ask }), false);
  assert.equal(asked, 1);
  assert.equal(await ensureToken({ demo: false, ask: async () => { setToken('t'); return true; } }), true);
  assert.equal(await ensureToken({ demo: false, ask }), true);
  assert.equal(asked, 1);
  setToken('');
});
