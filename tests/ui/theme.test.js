import test from 'node:test';
import assert from 'node:assert/strict';
import { THEME_KEY, nextTheme, resolveTheme, readTheme, saveTheme, themeLabel } from '../../trip/js/ui/theme.js';

const memoryStorage = (init = {}) => {
  const map = new Map(Object.entries(init));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), map };
};

test('theme cycles Tự động -> Sáng -> Tối -> Tự động; junk restarts the cycle', () => {
  assert.equal(nextTheme('auto'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(nextTheme('dark'), 'auto');
  assert.equal(nextTheme('purple'), 'light');
});

test('resolveTheme follows the system only in auto', () => {
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme(undefined, true), 'dark');
});

test('readTheme/saveTheme use ui.theme and fall back to auto', () => {
  assert.equal(THEME_KEY, 'ui.theme');
  const s = memoryStorage();
  assert.equal(readTheme(s), 'auto');
  saveTheme(s, 'dark');
  assert.equal(s.map.get('ui.theme'), '"dark"');
  assert.equal(readTheme(s), 'dark');
  assert.equal(readTheme(memoryStorage({ 'ui.theme': '"neon"' })), 'auto');
  assert.equal(readTheme(memoryStorage({ 'ui.theme': '{bad' })), 'auto');
  assert.equal(readTheme(null), 'auto');
});

test('readTheme survives a throwing storage', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
  assert.equal(readTheme(broken), 'auto');
  assert.doesNotThrow(() => saveTheme(broken, 'light'));
});

test('themeLabel gives the Vietnamese name and icon', () => {
  assert.deepEqual(themeLabel('auto'), { icon: '🌗', text: 'Tự động' });
  assert.deepEqual(themeLabel('light'), { icon: '☀️', text: 'Sáng' });
  assert.deepEqual(themeLabel('dark'), { icon: '🌙', text: 'Tối' });
});
