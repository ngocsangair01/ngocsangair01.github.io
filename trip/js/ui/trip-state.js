// Pure helpers for the on-trip screen: which stop is current, what was visited today, cost input parsing,
// and optimistic updates of the local {trip, stops, lastCostByPlace} copy (writes are queued in real mode).
import { dayKeyOf, restEndAt, nextRestStart } from '../domain/rest-windows.js';
import { travelMinutes } from '../domain/geo.js';
import { plannableOpenAt, plannableNextOpenAt } from '../domain/opening-hours.js';
import { ApiError } from '../data/apps-script-client.js';
import { isoVnOrString } from '../data/iso.js';
import { isFillingPlace } from '../domain/kinds.js';
import { buildRhythm, restEndIn, restStartAfter } from '../domain/day-rhythm.js';

const MIN_MS = 60000;
const addMin = (t, min) => new Date(t.getTime() + min * MIN_MS);
const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);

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

/** actualDoneAt (Date) of the last done stop at a place that is primarily a meal, or null (spec v2 meal gap). */
export function lastMealAt(stops, placesById) {
  const meal = [...stops]
    .sort(bySeq)
    .filter((s) => isDone(s) && placesById.has(s.placeId) && isFillingPlace(placesById.get(s.placeId)))
    .at(-1);
  return meal ? new Date(meal.actualDoneAt) : null;
}

/** Cost typed in thousands ('120' -> 120000). Empty means skip (cost null); anything but digits is invalid. */
export function parseCostK(text) {
  const value = String(text ?? '').trim();
  if (!value) return { ok: true, cost: null };
  if (!/^\d+$/.test(value)) return { ok: false };
  const cost = Number(value) * 1000;
  return Number.isSafeInteger(cost) ? { ok: true, cost } : { ok: false };
}

/**
 * The trip's rest value as an object ({} when none); tolerates the sheet's JSON string form.
 * v1 trips hold {lunch, night} windows, v2 trips {v: 2, checkIn, checkOut, wake}, v3 trips {v: 3, checkOut, breaks}
 * (all read by domain/rest-schedule.js scheduleOf).
 */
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

/**
 * Display-only re-timing of the not-done stops from what actually happened (spec 7.5, ruling R18).
 * Starts at the last actualDoneAt (or the current stop's actualStartedAt); each stop arrives at the previous
 * leave + travel, moved out of the active rest breaks and past closed hours, and leaves after its stay, cut at
 * the next break start — the planner's rules. With trip {startAt, endAt} the breaks come from the trip's rest
 * (v3 schedule, v2 hotel or v1 windows mapped per night); without it, v1 daily windows are used as before.
 * A stop never moves onto an earlier trip day than planned (the gap is a night, not free time).
 * Nothing is persisted, so every device derives the same times from the same sheet rows.
 */
export function shiftTail(stops, placesById, rest, trip = null) {
  const sorted = [...stops].sort(bySeq);
  const start = trip ? new Date(trip.startAt) : null;
  const end = trip ? new Date(trip.endAt) : null;
  const rhythm = start && end && end > start ? buildRhythm({ startAt: start, endAt: end, rest }) : null;
  const outOfRest = (t) => (rhythm ? restEndIn(rhythm, t) : restEndAt(rest, t)) ?? t;
  const restAfter = (t) => (rhythm ? restStartAfter(rhythm, t) : nextRestStart(rest, t));
  const dayOf = (t) => (rhythm ? rhythm.dayIndexOf(t) : dayKeyOf(rest, t));
  const last = sorted.filter(isDone).at(-1) ?? null;
  const first = sorted.find((s) => !isDone(s));
  if (!first || (!last && !first.actualStartedAt)) return stops;
  let prev = last ? placesById.get(last.placeId) : null;
  let t = last ? new Date(last.actualDoneAt) : null;
  const shifted = new Map();
  for (const s of sorted) {
    if (isDone(s)) continue;
    const place = placesById.get(s.placeId);
    let arrive;
    if (s === first && s.actualStartedAt) {
      arrive = new Date(s.actualStartedAt);
    } else {
      arrive = addMin(t, travelMinutes(coords(prev), coords(place)).minutes);
      arrive = outOfRest(arrive);
      if (place?.hours && plannableOpenAt(place.hours, arrive) === false) {
        arrive = plannableNextOpenAt(place.hours, arrive) ?? arrive; // wait for opening (R20 window too), as the planner does
        arrive = outOfRest(arrive);
      }
      const planned = new Date(s.plannedArrive);
      if (!Number.isNaN(planned.getTime()) && dayOf(arrive) < dayOf(planned)) arrive = planned;
    }
    let leave = addMin(arrive, place?.stayMinutes ?? 60);
    const restStart = restAfter(arrive);
    if (restStart && restStart < leave) leave = restStart;
    shifted.set(s.seq, { plannedArrive: isoVnOrString(arrive), plannedLeave: isoVnOrString(leave) });
    prev = place;
    t = leave;
  }
  return stops.map((s) => (shifted.has(s.seq) ? { ...s, ...shifted.get(s.seq) } : s));
}

/** Toast text for a queued write the server rejected; stale_trip also asks the trip screen to reload. */
export function dropNotice(error) {
  if (error instanceof ApiError && error.code === 'stale_trip') {
    return { text: 'Chuyến đi đã thay đổi trên máy khác, đang tải lại', reload: true };
  }
  return { text: 'Một thao tác không gửi được và đã bị bỏ qua', reload: false };
}
