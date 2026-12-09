import { ApiError } from './apps-script-client.js';
import { safeStorage, readJson, writeJson } from './safe-storage.js';

export const QUEUE_KEY = 'trip.queue.v1';

const DROP_CODES = new Set(['stale_trip', 'not_found', 'bad_request', 'unknown_action']);

let seq = 0;
const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Offline write queue. Items {id, action, payload, enqueuedAt} persist in trip.queue.v1
 * and flush FIFO. NetworkError and any ApiError except stale_trip/not_found/bad_request/unknown_action
 * keep the item and stop the flush; those four drop it and call onDrop(item, error).
 * An `unauthorized` stop also calls onUnauthorized(error), at most once per flush (the flush ends there).
 */
export function createWriteQueue({ client, storage, onDrop = () => {}, onUnauthorized = () => {} }) {
  const store = safeStorage(storage);
  const load = () => {
    const v = readJson(store, QUEUE_KEY, []);
    return Array.isArray(v) ? v : [];
  };
  const save = (items) => writeJson(store, QUEUE_KEY, items);
  let flushing = null;

  async function run() {
    for (;;) {
      const items = load();
      if (items.length === 0) return;
      const item = items[0];
      try {
        await client.post(item.action, item.payload);
      } catch (err) {
        // Only errors that can never succeed on retry drop the item; everything else keeps it.
        if (err instanceof ApiError && err.code === 'unauthorized') {
          onUnauthorized(err);
          return;
        }
        if (!(err instanceof ApiError) || !DROP_CODES.has(err.code)) return;
        save(load().filter((i) => i.id !== item.id));
        onDrop(item, err);
        continue;
      }
      save(load().filter((i) => i.id !== item.id));
    }
  }

  return {
    async enqueue(action, payload) {
      save([...load(), { id: newId(), action, payload, enqueuedAt: new Date().toISOString() }]);
    },
    flush() {
      if (!flushing) flushing = run().finally(() => { flushing = null; });
      return flushing;
    },
    size() {
      return load().length;
    },
    /** Flush whenever the browser comes back online. No-op without addEventListener. */
    attachOnlineListener(target = globalThis) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener('online', () => {
        this.flush().catch(() => {});
      });
    },
  };
}
