// Itinerary planner: beam search over open places, honouring rest windows and per-day diversity.
import { MAX_STOPS_PER_DAY, NEAR_CLOSE_MIN, MAX_PLANS, CANDIDATES } from './config.js';
import { isOpenAt, minutesUntilClose, nextOpenAt } from './opening-hours.js';
import { travelMinutes } from './geo.js';
import { restEndAt, nextRestStart, dayKeyOf, nextDayStart, dayDiff } from './rest-windows.js';

const MIN_MS = 60000;
const MIN_STAY_MIN = 15; // shorter visits are not worth planning
const MAX_WAIT_MIN = 180; // don't idle longer than this for a place to open
const MAX_SHIFTS = 8; // rest / full-day / opening adjustments per candidate
const PENALTY = { near_close: 30, closes_during: 45, unknown_hours: 20, unverified: 25, no_coords: 0 };
const JITTER = 15;

const addMin = (t, min) => new Date(t.getTime() + min * MIN_MS);
const diffMin = (a, b) => Math.round((b.getTime() - a.getTime()) / MIN_MS);
const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);

/**
 * Find the earliest valid arrival at `place` from `state`, then the leave time and warnings.
 * Returns null when the place cannot be visited.
 */
function tryStop(state, place, ctx) {
  const { rest, endAt } = ctx;
  const leg = state.last ? travelMinutes(coords(state.last), coords(place)) : { minutes: 0 };
  let arrive = addMin(state.t, leg.minutes);
  let waitMin = 0;
  let open = null;
  let settled = false;
  for (let i = 0; i < MAX_SHIFTS && arrive < endAt; i++) {
    const restEnd = restEndAt(rest, arrive);
    if (restEnd) {
      arrive = restEnd;
      continue;
    }
    if ((state.countByDay.get(dayKeyOf(rest, arrive)) ?? 0) >= MAX_STOPS_PER_DAY) {
      arrive = nextDayStart(rest, arrive);
      continue;
    }
    open = isOpenAt(place.hours, arrive);
    if (open === false) {
      const next = nextOpenAt(place.hours, arrive);
      if (!next) return null;
      waitMin += diffMin(arrive, next);
      arrive = next;
      continue;
    }
    settled = true;
    break;
  }
  if (!settled || waitMin > MAX_WAIT_MIN || arrive >= endAt) return null;

  const day = dayKeyOf(rest, arrive);
  if (state.keysByDay.get(day)?.has(place.diversityKey)) return null;

  let planned = addMin(arrive, place.stayMinutes);
  const restStart = nextRestStart(rest, arrive);
  if (restStart && restStart < planned) planned = restStart;

  const warnings = [];
  let leave = planned;
  const untilClose = minutesUntilClose(place.hours, arrive);
  if (untilClose !== null) {
    if (untilClose <= NEAR_CLOSE_MIN) warnings.push('near_close');
    const close = addMin(arrive, untilClose);
    if (close < planned) {
      leave = close;
      warnings.push('closes_during');
    }
  }
  if (open === null) warnings.push('unknown_hours');
  if (place.status === 'unverified') warnings.push('unverified');
  if (state.last && (!coords(state.last) || !coords(place))) warnings.push('no_coords');

  if (diffMin(arrive, leave) < MIN_STAY_MIN || leave > endAt) return null;

  const stop = { placeId: place.id, arriveAt: arrive, leaveAt: leave, travelMin: leg.minutes, waitMin, warnings };
  const score = leg.minutes + waitMin + warnings.reduce((s, w) => s + PENALTY[w], 0) + ctx.rng() * JITTER;
  return { stop, day, score };
}

function extend(state, place, { stop, day, score }) {
  const keysByDay = new Map(state.keysByDay);
  keysByDay.set(day, new Set(keysByDay.get(day)).add(place.diversityKey));
  const countByDay = new Map(state.countByDay);
  countByDay.set(day, (countByDay.get(day) ?? 0) + 1);
  return {
    t: stop.leaveAt,
    last: place,
    visited: new Set(state.visited).add(place.id),
    keysByDay,
    countByDay,
    stops: [...state.stops, { stop, day, key: place.diversityKey }],
    score: state.score + score,
  };
}

function initialState(places, startAt, rest, from) {
  const state = { t: startAt, last: null, visited: new Set(), keysByDay: new Map(), countByDay: new Map(), stops: [], score: 0 };
  if (!from) return state;
  const day = dayKeyOf(rest, from.at);
  state.t = from.at;
  // An unknown place still counts as "somewhere": the first leg is then estimated without coordinates.
  state.last = places.find((p) => p.id === from.placeId) ?? { id: from.placeId, lat: null, lng: null };
  state.visited = new Set([...(from.visitedIds ?? []), from.placeId]);
  state.keysByDay.set(day, new Set(from.usedKeysToday ?? []));
  state.countByDay.set(day, from.stopsToday ?? 0);
  return state;
}

function toPlan(state, startKey, rank) {
  const days = [];
  for (const { stop, day } of state.stops) {
    const index = dayDiff(startKey, day);
    if (days.at(-1)?.index !== index) days.push({ index, stops: [] });
    days.at(-1).stops.push(stop);
  }
  return {
    id: `plan-${rank}`,
    signature: state.signature,
    days,
    warningCount: state.stops.reduce((n, s) => n + s.stop.warnings.length, 0),
  };
}

function signatureOf(state, startKey) {
  const byDay = new Map();
  for (const { day, key } of state.stops) {
    const index = dayDiff(startKey, day);
    byDay.set(index, [...(byDay.get(index) ?? []), key]);
  }
  return [...byDay].map(([index, keys]) => `${index}:${keys.join('>')}`).join('|');
}

/**
 * Generate up to MAX_PLANS distinct itineraries.
 * @returns {Array<{id, signature, days: Array<{index, stops}>, warningCount}>}
 */
export function generatePlans({ places, startAt, endAt, rest = {}, rng = Math.random, from = null }) {
  if (!(startAt instanceof Date) || !(endAt instanceof Date) || Number.isNaN(startAt - endAt)) {
    throw new RangeError('generatePlans: startAt and endAt must be valid Dates');
  }
  if (endAt <= startAt) throw new RangeError('generatePlans: endAt must be after startAt');

  const ctx = { rest, endAt, rng };
  const pool = places.filter((p) => p.status !== 'closed_permanently');
  const startKey = dayKeyOf(rest, startAt);
  const tripDays = dayDiff(startKey, dayKeyOf(rest, endAt)) + 1;
  const maxIterations = MAX_STOPS_PER_DAY * tripDays + 2;

  let beam = [initialState(places, startAt, rest, from)];
  const finished = [];
  for (let i = 0; i < maxIterations && beam.length; i++) {
    const expansions = [];
    for (const state of beam) {
      let extended = false;
      for (const place of pool) {
        if (state.visited.has(place.id)) continue;
        const found = tryStop(state, place, ctx);
        if (!found) continue;
        expansions.push(extend(state, place, found));
        extended = true;
      }
      if (!extended) finished.push(state);
    }
    expansions.sort((a, b) => a.score - b.score);
    beam = expansions.slice(0, CANDIDATES);
  }
  finished.push(...beam);

  const ranked = finished
    .filter((s) => s.stops.length > 0)
    .map((s) => Object.assign(s, { signature: signatureOf(s, startKey) }))
    .sort((a, b) => b.stops.length - a.stops.length || a.score - b.score);
  const seen = new Set();
  const plans = [];
  for (const state of ranked) {
    if (seen.has(state.signature)) continue;
    seen.add(state.signature);
    plans.push(toPlan(state, startKey, plans.length + 1));
    if (plans.length === MAX_PLANS) break;
  }
  return plans;
}
