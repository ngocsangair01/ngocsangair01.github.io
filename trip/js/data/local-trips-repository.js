import { ApiError } from './apps-script-client.js';
import { isoVnOrString, toIsoVn } from './iso.js';
import { safeStorage, readJson, writeJson } from './safe-storage.js';

export const LOCAL_TRIP_KEY = 'trip.localTrip.v1';

const newId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : String(Date.now()));

/** Same interface as the trips repository, but state lives only in localStorage (fallback mode). */
export function createLocalTripsRepository({ storage }) {
  const store = safeStorage(storage);
  const load = () => readJson(store, LOCAL_TRIP_KEY);
  const save = (state) => writeJson(store, LOCAL_TRIP_KEY, state);
  const nowIso = () => new Date().toISOString();

  const lastCosts = (stops) => {
    const best = {};
    for (const s of stops) {
      if (s.cost === null || !s.actualDoneAt) continue;
      if (!best[s.placeId] || s.actualDoneAt >= best[s.placeId].at) best[s.placeId] = { at: s.actualDoneAt, cost: s.cost };
    }
    return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.cost]));
  };

  function mutateActive(tripId, fn) {
    const state = load();
    if (!state || state.trip.status !== 'active') throw new ApiError('not_found');
    if (state.trip.tripId !== tripId) throw new ApiError('stale_trip');
    fn(state);
    state.trip.updatedAt = nowIso();
    save(state);
    return { tripId, updatedAt: state.trip.updatedAt };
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

  return {
    async getActive() {
      const state = load();
      if (!state || state.trip.status !== 'active') return { trip: null, stops: [], lastCostByPlace: lastCosts(state ? state.stops : []) };
      return { trip: state.trip, stops: state.stops, lastCostByPlace: lastCosts(state.stops) };
    },
    async create({ startAt, endAt, rest, stops }) {
      const tripId = newId();
      const now = nowIso();
      save({
        trip: { tripId, createdAt: now, startAt: toIsoVn(startAt), endAt: toIsoVn(endAt), restWindows: rest ?? null, status: 'active', updatedAt: now },
        stops: newStops(tripId, 1, stops, 'plan'),
      });
      return { tripId, updatedAt: now };
    },
    async startStop({ tripId, seq, at }) {
      return mutateActive(tripId, (state) => {
        const s = state.stops.find((x) => x.seq === seq);
        if (!s) throw new ApiError('not_found');
        s.actualStartedAt = isoVnOrString(at);
      });
    },
    async completeStop({ tripId, seq, at, cost }) {
      return mutateActive(tripId, (state) => {
        const s = state.stops.find((x) => x.seq === seq);
        if (!s) throw new ApiError('not_found');
        s.actualDoneAt = isoVnOrString(at);
        s.cost = cost === undefined ? null : cost;
      });
    },
    async replaceRemainingStops({ tripId, afterSeq, stops }) {
      return mutateActive(tripId, (state) => {
        state.stops = [
          ...state.stops.filter((s) => s.seq <= afterSeq),
          ...newStops(tripId, afterSeq + 1, stops, 'user_override'),
        ];
      });
    },
    async finish(tripId) {
      return mutateActive(tripId, (state) => {
        state.trip.status = 'done';
      });
    },
  };
}
