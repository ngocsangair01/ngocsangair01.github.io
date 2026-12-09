// Itinerary planner: beam search over open places, honouring rest windows and per-day diversity.
import { MAX_STOPS_PER_DAY, NEAR_CLOSE_MIN, MAX_PLANS, CANDIDATES } from './config.js';
import { plannableOpenAt, minutesUntilClose, plannableNextOpenAt } from './opening-hours.js';
import { travelMinutes } from './geo.js';
import { restEndAt, nextRestStart, dayKeyOf, nextDayStart, dayDiff } from './rest-windows.js';

const MIN_MS = 60000;
const MIN_STAY_MIN = 15; // shorter visits are not worth planning
const MAX_WAIT_MIN = 180; // don't idle longer than this (within one trip day) for a place to open
const PREFIX_CAP = 2; // beam states allowed per key-sequence-so-far, so variety survives pruning
const DAY0_WEIGHT = 3; // a differing first-day position counts this much in plan distance
const DAY0_CAP = 4; // beam states per day-0 key sequence (CANDIDATES / MAX_PLANS), so first days stay varied
const MAX_SHIFTS = 8; // rest / full-day / opening adjustments per candidate
const PENALTY = { near_close: 30, closes_during: 45, unknown_hours: 20, unverified: 25, no_coords: 0 };
const JITTER = 15;
const FIRST_STOP_EXCLUDED = new Set(['near_close', 'closes_during', 'unknown_hours', 'unverified']);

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
    open = plannableOpenAt(place.hours, arrive); // unknown hours count as closed outside 07:00-22:00 (R20)
    if (open === false) {
      const next = plannableNextOpenAt(place.hours, arrive);
      if (!next) return null;
      // A wait into the next trip day is an overnight gap (like the day-full jump), not idling.
      if (dayKeyOf(rest, next) === dayKeyOf(rest, arrive)) waitMin += diffMin(arrive, next);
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

function keysByDayIndex(state, startKey) {
  const byDay = new Map();
  for (const { day, key } of state.stops) {
    const index = dayDiff(startKey, day);
    byDay.set(index, [...(byDay.get(index) ?? []), key]);
  }
  return byDay;
}

const signatureOf = (state, startKey) =>
  [...keysByDayIndex(state, startKey)].map(([index, keys]) => `${index}:${keys.join('>')}`).join('|');

// Count of per-day key positions that differ (a missing stop counts as different); day 0 weighs more.
function distance(a, b) {
  let d = 0;
  for (const index of new Set([...a.byDay.keys(), ...b.byDay.keys()])) {
    const ka = a.byDay.get(index) ?? [];
    const kb = b.byDay.get(index) ?? [];
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      if (ka[i] !== kb[i]) d += index === 0 ? DAY0_WEIGHT : 1;
    }
  }
  return d;
}

const byQuality = (a, b) => b.stops.length - a.stops.length || a.score - b.score;

// Keep the best expansions, at most PREFIX_CAP per key sequence so far and DAY0_CAP per day-0 key
// sequence (so plans with different first days survive later-day pruning); leftovers fill free slots.
function prune(expansions, startKey) {
  const perPrefix = new Map();
  const perDay0 = new Map();
  const kept = [];
  const overflow = [];
  for (const state of expansions.sort((a, b) => a.score - b.score)) {
    const prefix = signatureOf(state, startKey);
    const n = perPrefix.get(prefix) ?? 0;
    if (n >= PREFIX_CAP) continue;
    const day0 = prefix.split('|')[0];
    const m = perDay0.get(day0) ?? 0;
    if (m >= DAY0_CAP) {
      overflow.push(state);
      continue;
    }
    perPrefix.set(prefix, n + 1);
    perDay0.set(day0, m + 1);
    kept.push(state);
    if (kept.length === CANDIDATES) return kept;
  }
  return [...kept, ...overflow.slice(0, CANDIDATES - kept.length)];
}

// Best plan first, then greedily the one farthest (max-min distance) from those picked.
// Only plans with at least (most stops - 1) stops compete, so short plans don't win on distance.
function selectDiverse(finished, startKey) {
  const best = new Map();
  for (const state of finished.filter((s) => s.stops.length > 0).sort(byQuality)) {
    const signature = signatureOf(state, startKey);
    if (!best.has(signature)) best.set(signature, Object.assign(state, { signature, byDay: keysByDayIndex(state, startKey) }));
  }
  const pool = [...best.values()];
  if (!pool.length) return [];
  const minStops = pool[0].stops.length - 1;
  const remaining = pool.filter((s) => s.stops.length >= minStops);
  const picked = [remaining.shift()];
  while (picked.length < MAX_PLANS && remaining.length) {
    let bestIdx = 0;
    let bestDist = -1;
    remaining.forEach((cand, i) => {
      const d = Math.min(...picked.map((p) => distance(p, cand)));
      if (d > bestDist) [bestIdx, bestDist] = [i, d]; // ties keep the earlier (better-ranked) one
    });
    picked.push(remaining.splice(bestIdx, 1)[0]);
  }
  return picked;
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
      let found = [];
      for (const place of pool) {
        if (state.visited.has(place.id)) continue;
        const hit = tryStop(state, place, ctx);
        if (hit) found.push({ place, hit });
      }
      // Spec 7.4 / R20: a fresh plan's first stop is open, with known hours and a verified place, whenever one exists.
      if (!from && state.stops.length === 0) {
        const clean = found.filter(({ hit }) => !hit.stop.warnings.some((w) => FIRST_STOP_EXCLUDED.has(w)));
        if (clean.length) found = clean;
      }
      if (!found.length) finished.push(state);
      for (const { place, hit } of found) expansions.push(extend(state, place, hit));
    }
    beam = prune(expansions, startKey);
  }
  finished.push(...beam);

  return selectDiverse(finished, startKey).map((state, i) => toPlan(state, startKey, i + 1));
}
