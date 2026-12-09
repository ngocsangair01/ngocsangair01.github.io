import { ApiError, NetworkError } from './apps-script-client.js';
import { safeStorage, readJson, writeJson } from './safe-storage.js';

export const QUEUE_KEY = 'trip.queue.v1';

let seq = 0;
const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Offline write queue. Items {id, action, payload, enqueuedAt} persist in trip.queue.v1
 * and flush FIFO. NetworkError / busy keep the item and stop the flush; any other ApiError
 * drops the item and calls onDrop(item, error).
 */
export function createWriteQueue({ client, storage, onDrop = () => {} }) {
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
        if (err instanceof NetworkError || (err instanceof ApiError && err.code === 'busy')) return;
        if (!(err instanceof ApiError)) throw err;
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
