// Wires repositories for the app. Real mode talks to the Apps Script API; demo mode (?demo=1, ruling R16)
// serves places from the test fixture and keeps trips in localStorage, so the UI works before deploy.
import { createClient } from './data/apps-script-client.js';
import { API_URL } from './data/endpoint.js';
import { createPlacesRepository } from './data/places-repository.js';
import { createTripsRepository } from './data/trips-repository.js';
import { createLocalTripsRepository } from './data/local-trips-repository.js';
import { createWriteQueue } from './data/write-queue.js';
import { getToken } from './data/token.js';

const DEMO_PREFIX = 'demo.';

// Demo data must never land in the real cache or the real local trip.
const prefixedStorage = (storage, prefix) =>
  storage && {
    getItem: (k) => storage.getItem(prefix + k),
    setItem: (k, v) => storage.setItem(prefix + k, v),
    removeItem: (k) => storage.removeItem(prefix + k),
  };

async function demoClient() {
  const { HEADERS } = await import('../../tests/fixtures/sheet-v1-rows.js');
  const { DEMO_ROWS } = await import('../../tests/fixtures/hp-rows.js');
  const data = { headers: HEADERS, rows: DEMO_ROWS.map((r) => HEADERS.map((h) => r[h])), rev: 'demo-v2' };
  return {
    async get(action) {
      if (action === 'places.list') return structuredClone(data);
      throw new Error(`demo client: unsupported action ${action}`);
    },
    async post(action) {
      throw new Error(`demo client: unsupported action ${action}`);
    },
  };
}

/**
 * createAppContext({demo, fetch, storage, onDrop, onUnauthorized, apiUrl}) -> {places, trips, queue, demo, configured}.
 * configured is false only in real mode without an API URL.
 */
export async function createAppContext({ demo, fetch, storage, onDrop = () => {}, onUnauthorized = () => {}, apiUrl = API_URL }) {
  if (demo) {
    const store = prefixedStorage(storage, DEMO_PREFIX);
    const client = await demoClient();
    return {
      demo: true,
      configured: true,
      places: createPlacesRepository({ client, storage: store }),
      trips: createLocalTripsRepository({ storage: store }),
      queue: createWriteQueue({ client, storage: store, onDrop }),
    };
  }
  const client = createClient({ fetch, url: apiUrl, getToken });
  const queue = createWriteQueue({ client, storage, onDrop, onUnauthorized });
  return {
    demo: false,
    configured: Boolean(apiUrl),
    places: createPlacesRepository({ client, storage }),
    trips: createTripsRepository({ client, queue }),
    queue,
  };
}
