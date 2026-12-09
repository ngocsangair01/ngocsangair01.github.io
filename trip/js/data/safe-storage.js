/**
 * Wrap a Storage-like object so access never throws (private mode, quota, disabled storage).
 * On any failure the wrapper falls back to an in-memory Map for the rest of its life.
 */
export function safeStorage(storage) {
  const memory = new Map();
  let broken = !storage;
  const guard = (fn, fallback) => {
    if (broken) return fallback();
    try {
      return fn();
    } catch {
      broken = true;
      return fallback();
    }
  };
  return {
    getItem(key) {
      return guard(() => storage.getItem(key), () => (memory.has(key) ? memory.get(key) : null));
    },
    setItem(key, value) {
      guard(() => storage.setItem(key, value), () => memory.set(key, String(value)));
    },
    removeItem(key) {
      guard(() => storage.removeItem(key), () => memory.delete(key));
    },
  };
}

/** Read and parse a JSON value; returns fallback on missing or corrupt data. */
export function readJson(store, key, fallback = null) {
  const raw = store.getItem(key);
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJson(store, key, value) {
  store.setItem(key, JSON.stringify(value));
}
