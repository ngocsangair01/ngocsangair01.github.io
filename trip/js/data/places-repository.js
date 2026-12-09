import { mapPlaces } from './sheet-v1-mapper.js';
import { safeStorage, readJson, writeJson } from './safe-storage.js';

export const PLACES_KEY = 'trip.places.v1';

const toObjects = ({ headers, rows }) =>
  rows.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ''])));

/** createPlacesRepository({client, storage}) -> {cached(), refresh()}. Cache: {rev, headers, rows}. */
export function createPlacesRepository({ client, storage }) {
  const store = safeStorage(storage);
  const readCache = () => {
    const c = readJson(store, PLACES_KEY);
    return c && Array.isArray(c.headers) && Array.isArray(c.rows) ? c : null;
  };

  return {
    cached() {
      const c = readCache();
      return c ? mapPlaces(toObjects(c)) : null;
    },
    async refresh() {
      const data = await client.get('places.list');
      const prev = readCache();
      if (prev && prev.rev === data.rev) return { places: mapPlaces(toObjects(prev)), changed: false };
      writeJson(store, PLACES_KEY, { rev: data.rev, headers: data.headers, rows: data.rows });
      return { places: mapPlaces(toObjects(data)), changed: true };
    },
  };
}
