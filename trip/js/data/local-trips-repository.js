import { ApiError } from './apps-script-client.js';
import { isoVnOrString, toIsoVn } from './iso.js';
import { safeStorage, readJson, writeJson } from './safe-storage.js';

// Demo / fallback backend: same interface as the trips repository, state only in localStorage.
// Holds every trip (saved itineraries, spec 2026-12-11) as {trips, stops}; an older single-trip state
// ({trip, stops} under LOCAL_TRIP_KEY) is read once into it.
export const LOCAL_TRIP_KEY = 'trip.localTrip.v1';
export const LOCAL_TRIPS_KEY = 'trip.localTrips.v2';
const NAME_MAX = 80;

const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `t${Date.now()}${Math.random()}`);

/** Trimmed name or 'Chuyến dd/mm' from the start (ISO string, local date as written). */
export function tripNameOrDefault(name, startAt) {
  const t = typeof name === 'string' ? name.trim() : '';
  if (t) return t;
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(startAt ?? ''));
  return m ? `Chuyến ${m[2]}/${m[1]}` : 'Chuyến';
}

export function createLocalTripsRepository({ storage }) {
  const store = safeStorage(storage);
  const nowIso = () => new Date().toISOString();
  let seqClock = 0; // tie-break for trips created in the same millisecond

  const load = () => {
    const state = readJson(store, LOCAL_TRIPS_KEY);
    if (state && Array.isArray(state.trips) && Array.isArray(state.stops)) return state;
    const legacy = readJson(store, LOCAL_TRIP_KEY);
    return legacy?.trip ? { trips: [legacy.trip], stops: legacy.stops ?? [] } : { trips: [], stops: [] };
  };
  const persist = (state) => writeJson(store, LOCAL_TRIPS_KEY, state);
  const named = (trip) => ({ ...trip, name: tripNameOrDefault(trip.name, trip.startAt) });
  const stopsOf = (state, tripId) => state.stops.filter((s) => s.tripId === tripId).sort((a, b) => a.seq - b.seq);
  const visible = (state, tripId) => {
    const trip = state.trips.find((t) => t.tripId === tripId);
    if (!trip || trip.status === 'deleted') throw new ApiError('not_found');
    return trip;
  };
  const checkName = (name) => {
    if (name !== undefined && name !== null && (typeof name !== 'string' || name.trim().length > NAME_MAX)) throw new ApiError('bad_request');
  };

  const lastCosts = (stops) => {
    const best = {};
    for (const s of stops) {
      if (s.cost === null || !s.actualDoneAt) continue;
      if (!best[s.placeId] || s.actualDoneAt >= best[s.placeId].at) best[s.placeId] = { at: s.actualDoneAt, cost: s.cost };
    }
    return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.cost]));
  };

  const activeOf = (state) => state.trips.filter((t) => t.status === 'active').at(-1) ?? null;

  function mutateActive(tripId, fn) {
    const state = load();
    const trip = state.trips.find((t) => t.tripId === tripId);
    if (!trip) throw new ApiError(activeOf(state) ? 'stale_trip' : 'not_found');
    if (trip.status !== 'active') throw new ApiError('stale_trip');
    fn(state, trip);
    trip.updatedAt = nowIso();
    persist(state);
    return { tripId, updatedAt: trip.updatedAt };
  }

  const newStops = (tripId, startSeq, stops, source) =>
    stops.map((s, i) => ({
      tripId,
      seq: startSeq + i,
      placeId: s.placeId,
      plannedArrive: toIsoVn(s.arriveAt),
      plannedLeave: toIsoVn(s.leaveAt),
      actualStartedAt: '',
      actualDoneAt: '',
      cost: null,
      source: i === 0 ? source : 'plan',
    }));

  const abandonActive = (state, now) => {
    for (const t of state.trips) if (t.status === 'active') Object.assign(t, { status: 'abandoned', updatedAt: now });
  };

  function addTrip(state, { name, startAt, endAt, rest, stops }, status) {
    checkName(name);
    if (status === 'planned' && !stops?.length) throw new ApiError('bad_request');
    const tripId = newId();
    const now = nowIso();
    const start = toIsoVn(startAt);
    state.trips.push({ tripId, createdAt: now, order: ++seqClock, startAt: start, endAt: toIsoVn(endAt), restWindows: rest ?? null, status, updatedAt: now, name: tripNameOrDefault(name, start) });
    state.stops.push(...newStops(tripId, 1, stops, 'plan'));
    return { tripId, updatedAt: now };
  }

  return {
    async getActive() {
      const state = load();
      const trip = activeOf(state);
      return { trip: trip ? named(trip) : null, stops: trip ? stopsOf(state, trip.tripId) : [], lastCostByPlace: lastCosts(state.stops) };
    },
    async create(input) {
      const state = load();
      abandonActive(state, nowIso());
      const out = addTrip(state, input, 'active');
      persist(state);
      return out;
    },
    async list() {
      const state = load();
      const count = (id) => state.stops.filter((s) => s.tripId === id).length;
      return state.trips
        .map((t, i) => ({ t, i }))
        .filter(({ t }) => t.status !== 'deleted')
        .sort((a, b) => (b.t.createdAt > a.t.createdAt ? 1 : b.t.createdAt < a.t.createdAt ? -1 : b.i - a.i))
        .map(({ t }) => ({ tripId: t.tripId, name: tripNameOrDefault(t.name, t.startAt), startAt: t.startAt, endAt: t.endAt, status: t.status, stopCount: count(t.tripId), updatedAt: t.updatedAt }));
    },
    async get(tripId) {
      const state = load();
      return { trip: named(visible(state, tripId)), stops: stopsOf(state, tripId) };
    },
    async save({ tripId, name, startAt, endAt, rest, stops }) {
      const state = load();
      if (!tripId) {
        const out = addTrip(state, { name, startAt, endAt, rest, stops }, 'planned');
        persist(state);
        return out;
      }
      const trip = visible(state, tripId);
      if (trip.status !== 'planned') throw new ApiError('not_editable');
      checkName(name);
      if (!stops?.length) throw new ApiError('bad_request');
      const now = nowIso();
      const start = toIsoVn(startAt);
      Object.assign(trip, { startAt: start, endAt: toIsoVn(endAt), restWindows: rest ?? null, name: tripNameOrDefault(name, start), updatedAt: now });
      state.stops = [...state.stops.filter((s) => s.tripId !== tripId), ...newStops(tripId, 1, stops, 'plan')];
      persist(state);
      return { tripId, updatedAt: now };
    },
    async activate(tripId) {
      const state = load();
      const trip = visible(state, tripId);
      if (trip.status !== 'planned') throw new ApiError('not_editable');
      const now = nowIso();
      abandonActive(state, now);
      Object.assign(trip, { status: 'active', updatedAt: now });
      persist(state);
      return { tripId, updatedAt: now };
    },
    async remove(tripId) {
      const state = load();
      const trip = visible(state, tripId);
      if (trip.status === 'active') throw new ApiError('active_trip');
      const now = nowIso();
      Object.assign(trip, { status: 'deleted', updatedAt: now });
      persist(state);
      return { tripId, updatedAt: now };
    },
    async startStop({ tripId, seq, at }) {
      return mutateActive(tripId, (state) => {
        const s = stopsOf(state, tripId).find((x) => x.seq === seq);
        if (!s) throw new ApiError('not_found');
        s.actualStartedAt = isoVnOrString(at);
      });
    },
    async completeStop({ tripId, seq, at, cost }) {
      return mutateActive(tripId, (state) => {
        const s = stopsOf(state, tripId).find((x) => x.seq === seq);
        if (!s) throw new ApiError('not_found');
        s.actualDoneAt = isoVnOrString(at);
        s.cost = cost === undefined ? null : cost;
      });
    },
    async replaceRemainingStops({ tripId, afterSeq, stops }) {
      return mutateActive(tripId, (state) => {
        state.stops = [
          ...state.stops.filter((s) => s.tripId !== tripId || s.seq <= afterSeq),
          ...newStops(tripId, afterSeq + 1, stops, 'user_override'),
        ];
      });
    },
    async finish(tripId) {
      return mutateActive(tripId, (state, trip) => {
        trip.status = 'done';
      });
    },
  };
}
