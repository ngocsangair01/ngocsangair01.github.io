// Pure helpers for the on-trip screen: which stop is current, what was visited today, cost input parsing,
// and optimistic updates of the local {trip, stops, lastCostByPlace} copy (writes are queued in real mode).
import { dayKeyOf } from '../domain/rest-windows.js';
import { isoVnOrString } from '../data/iso.js';

const bySeq = (a, b) => a.seq - b.seq;
const isDone = (s) => Boolean(s.actualDoneAt);

/** First stop by seq without actualDoneAt, or null. */
export const currentStop = (stops) => [...stops].sort(bySeq).find((s) => !isDone(s)) ?? null;

/** Done stop with the highest seq, or null. */
export const lastDoneStop = (stops) => [...stops].sort(bySeq).filter(isDone).at(-1) ?? null;

/** placeIds of done stops in seq order (the last done place is last, as replanTail expects). */
export const visitedIdsOf = (stops) => [...stops].sort(bySeq).filter(isDone).map((s) => s.placeId);

/** diversityKeys of places done during the trip day of `at` (same day rule as the planner, ruling R8). */
export function usedKeysToday(stops, placesById, rest, at) {
  const today = dayKeyOf(rest, at);
  return [...stops]
    .sort(bySeq)
    .filter((s) => isDone(s) && dayKeyOf(rest, new Date(s.actualDoneAt)) === today)
    .map((s) => placesById.get(s.placeId)?.diversityKey)
    .filter(Boolean);
}

/** Cost typed in thousands ('120' -> 120000). Empty means skip (cost null); anything but digits is invalid. */
export function parseCostK(text) {
  const value = String(text ?? '').trim();
  if (!value) return { ok: true, cost: null };
  if (!/^\d+$/.test(value)) return { ok: false };
  const cost = Number(value) * 1000;
  return Number.isSafeInteger(cost) ? { ok: true, cost } : { ok: false };
}

/** The trip's rest windows as an object ({} when none); tolerates the sheet's JSON string form. */
export function restOf(trip) {
  let rest = trip?.restWindows ?? null;
  if (typeof rest === 'string') {
    try {
      rest = JSON.parse(rest);
    } catch {
      rest = null;
    }
  }
  return rest && typeof rest === 'object' ? rest : {};
}

const withStop = (state, seq, patch) => ({
  ...state,
  stops: state.stops.map((s) => (s.seq === seq ? { ...s, ...patch } : s)),
});

export const applyStart = (state, seq, at) => withStop(state, seq, { actualStartedAt: isoVnOrString(at) });

export function applyComplete(state, seq, at, cost) {
  const next = withStop(state, seq, { actualDoneAt: isoVnOrString(at), cost });
  if (cost === null) return next;
  const placeId = state.stops.find((s) => s.seq === seq)?.placeId;
  return { ...next, lastCostByPlace: { ...state.lastCostByPlace, [placeId]: cost } };
}

/** Mirrors trips.replaceRemainingStops: keep seq <= afterSeq, append `stops` (planner Stops), first one user_override. */
export function applyReplace(state, afterSeq, stops) {
  const tripId = state.trip.tripId;
  const added = stops.map((s, i) => ({
    tripId,
    seq: afterSeq + 1 + i,
    placeId: s.placeId,
    plannedArrive: isoVnOrString(s.arriveAt),
    plannedLeave: isoVnOrString(s.leaveAt),
    actualStartedAt: '',
    actualDoneAt: '',
    cost: null,
    source: i === 0 ? 'user_override' : 'plan',
  }));
  return { ...state, stops: [...state.stops.filter((s) => s.seq <= afterSeq), ...added] };
}
