import { safeStorage } from './safe-storage.js';

export const TOKEN_KEY = 'trip.token';

const defaultStorage = () => (typeof localStorage === 'undefined' ? null : localStorage);
let store = safeStorage(defaultStorage());

export function getToken() {
  return store.getItem(TOKEN_KEY) || '';
}

export function setToken(value) {
  if (value) store.setItem(TOKEN_KEY, String(value));
  else store.removeItem(TOKEN_KEY);
}

/** Test hook: point token access at another storage. */
export function useTokenStorage(storage) {
  store = safeStorage(storage);
}
