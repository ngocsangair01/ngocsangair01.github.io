// Itinerary planner (spec 2026-12-10 "Nhịp ngày"): beam search over the day slots (breakfast, lunch, …),
// filling each with an open place of a fitting kind, keeping meals 120 minutes apart and per-day diversity.
import { NEAR_CLOSE_MIN, MEAL_GAP_MIN, DEPART_BUFFER_MIN, FILLING_KINDS, KIND_RANK_STEP, FILL_BONUS, MAIN_SKIP_COST, CANDIDATES } from './config.js';
import { plannableOpenAt, minutesUntilClose, plannableNextOpenAt } from './opening-hours.js';
import { travelMinutes } from './geo.js';
import { matchKind } from './kinds.js';
import { buildRhythm, planMarkers, restStartAfter } from './day-rhythm.js';
import { prune, selectDiverse } from './plan-diversity.js';
import { mulberry32 } from './rng.js';

const MIN_MS = 60000;
const MIN_STAY_MIN = 15; // shorter visits are not worth planning
const LOOKAHEAD = 3; // fillable slots considered per expansion (the next one, or skip one or two)
const MAX_OPEN_SHIFTS = 4; // opening-time adjustments per candidate
const PENALTY = { near_close: 30, closes_during: 45, unknown_hours: 20, unverified: 25, no_coords: 0 };
const JITTER = 15;
const FIRST_STOP_EXCLUDED = new Set(['near_close', 'closes_during', 'unknown_hours', 'unverified']);
// Quán muốn đến: a placed must-visit place outweighs any skipped slot; sharing a category on a day with another
// stop is allowed for it, at a cost, only when nothing better fits.
const MUST_BONUS = 1000;
const MUST_KEY_CLASH = 60;
const FALLBACK_RANK = 5; // a must-visit place in a slot of another kind ranks after every matching kind
const MUST_RETRIES = 4; // extra searches (other seeds, wider beam) when the best plan misses feasible must places
const RETRY_BEAM = CANDIDATES * 3;
const RETRY_JITTER = JITTER * 6; // retries explore other placements of the must-visit places
const RETRY_SEED = 0x9e3779b1;
export const UNPLACED_REASONS = { closed: 'Không mở cửa trong thời gian chuyến đi', noSlot: 'Không còn khung giờ phù hợp' };

const addMin = (t, min) => new Date(t.getTime() + min * MIN_MS);
const diffMin = (a, b) => Math.round((b.getTime() - a.getTime()) / MIN_MS);
const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);
const maxDate = (a, b) => (a > b ? a : b);

/** Earliest valid visit of `place` in `slot` from `state`: {stop, cost} or null. */
function tryStop(state, place, slot, ctx) {
  let match = matchKind(place, slot.kinds);
  // A must-visit place never open in a slot of its own kinds may take any slot (its own kind kept).
  if (!match && ctx.fallback.has(place.id)) match = { kind: place.kinds[0], rank: FALLBACK_RANK };
  if (!match) return null;
  if (slot.needs && !state.filledByDay.get(slot.day)?.has(slot.needs)) return null;
  // Leaving day: after lunch only the trip home is left.
  if (slot.day === ctx.leavingDay && state.filledByDay.get(slot.day)?.has(ctx.endsDayCode)) return null;
  const must = ctx.must.has(place.id);
  const clash = state.keysByDay.get(slot.day)?.has(place.diversityKey);
  if (clash && !must) return null;

  const leg = state.last ? travelMinutes(coords(state.last), coords(place)) : { minutes: 0 };
  let arrive = maxDate(addMin(state.t, leg.minutes), slot.from);
  const filling = FILLING_KINDS.includes(match.kind);
  if (filling && state.lastMealLeave) arrive = maxDate(arrive, addMin(state.lastMealLeave, MEAL_GAP_MIN));
  let waitMin = 0;
  let open = plannableOpenAt(place.hours, arrive); // unknown hours count as closed outside 07:00-22:00 (R20)
  for (let i = 0; open === false && i < MAX_OPEN_SHIFTS; i++) {
    const next = plannableNextOpenAt(place.hours, arrive);
    if (!next || next > slot.to) return null;
    waitMin += diffMin(arrive, next);
    arrive = next;
    open = plannableOpenAt(place.hours, arrive);
  }
  if (open === false || arrive > slot.to || arrive >= ctx.endAt) return null;

  const warnings = [];
  let planned = addMin(arrive, place.stayMinutes);
  // A stay running into a break is cut at the break start (ăn đêm leaves before the night break).
  const restStart = restStartAfter(ctx.rhythm, arrive);
  if (restStart && restStart < planned) planned = restStart;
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
  const leaveBy = slot.day === ctx.lastDay ? ctx.departBy : ctx.endAt;
  if (diffMin(arrive, leave) < MIN_STAY_MIN || leave > leaveBy) return null;

  // A slot stays empty rather than taking a poor candidate (spec: "không ép nhét").
  const cost = match.rank * KIND_RANK_STEP + leg.minutes + warnings.reduce((s, w) => s + PENALTY[w], 0) + (clash ? MUST_KEY_CLASH : 0);
  if (cost > FILL_BONUS && !must) return null; // a must-visit place is never "too poor" for a slot of its kind
  const stop = {
    placeId: place.id,
    arriveAt: arrive,
    leaveAt: leave,
    travelMin: leg.minutes,
    waitMin,
    warnings,
    slot: slot.code,
    slotLabel: slot.label,
    kind: match.kind,
  };
  if (must) stop.mustVisit = true;
  return { stop, filling, must, score: cost - FILL_BONUS - (must ? MUST_BONUS : 0) + ctx.rng() * (ctx.jitter ?? JITTER) };
}

function extend(state, place, index, slot, hit, skip) {
  const sameSlot = index === state.cursor;
  const keysByDay = new Map(state.keysByDay);
  keysByDay.set(slot.day, new Set(keysByDay.get(slot.day)).add(place.diversityKey));
  const filledByDay = new Map(state.filledByDay);
  filledByDay.set(slot.day, new Set(filledByDay.get(slot.day)).add(slot.code));
  return {
    t: hit.stop.leaveAt,
    last: place,
    visited: new Set(state.visited).add(place.id),
    keysByDay,
    filledByDay,
    cursor: index,
    fills: (sameSlot ? state.fills : 0) + 1,
    lastMealLeave: hit.filling ? hit.stop.leaveAt : state.lastMealLeave,
    mainFilled: state.mainFilled + (slot.main && !(sameSlot && state.fills > 0) ? 1 : 0),
    mustPlaced: state.mustPlaced + (hit.must ? 1 : 0),
    stops: [...state.stops, { stop: hit.stop, day: slot.day, token: `${slot.code}=${place.diversityKey}` }],
    score: state.score + hit.score,
    skip: state.skip + skip,
  };
}

// Every fillable expansion of `state`: the current slot again (if repeatable) or one of the next slots.
function expand(state, pool, ctx) {
  const out = [];
  let fillable = 0;
  let skip = 0;
  for (let i = state.cursor; i < ctx.slots.length && fillable < LOOKAHEAD; i++) {
    const slot = ctx.slots[i];
    const started = i === state.cursor && state.fills > 0;
    if (started && state.fills >= slot.repeat) continue;
    // A repeated slot's next stop is of a kind it has not served yet (ăn vặt, then ngồi uống nước).
    const prevKind = started ? state.stops.at(-1).stop.kind : null;
    const wanted = prevKind ? { ...slot, kinds: slot.kinds.filter((k) => k !== prevKind) } : slot;
    let any = false;
    if (slot.to >= state.t) {
      for (const place of pool) {
        if (state.visited.has(place.id)) continue;
        const hit = tryStop(state, place, wanted, ctx);
        if (!hit) continue;
        any = true;
        out.push({ place, index: i, slot, hit, skip });
      }
    }
    if (any) fillable++;
    if (!started) skip += slot.main ? MAIN_SKIP_COST : FILL_BONUS;
  }
  return out;
}

// Whether `place` can be open on arrival in `slot` early enough for a visit before the day's leave limit
// (Giờ về - 30 min on the last day). Unknown hours count only within 07:00–22:00 (R20).
function opensInSlot(place, slot, ctx, startAt) {
  const from = maxDate(slot.from, startAt);
  const leaveBy = slot.day === ctx.lastDay ? ctx.departBy : ctx.endAt;
  const latest = new Date(Math.min(slot.to.getTime(), leaveBy.getTime() - MIN_STAY_MIN * MIN_MS));
  if (latest < from) return false;
  if (plannableOpenAt(place.hours, from) !== false) return true;
  const next = plannableNextOpenAt(place.hours, from);
  return Boolean(next) && next <= latest;
}

// Requested must-visit ids -> {ids (known, unvisited, in order), active (plannable Set), fallback (active ones
// only open in slots of other kinds), reasons (Map id -> reason)}. "Not open" means no usable slot of any kind
// (breaks, departure buffer and the leaving-day cut included) finds the place open.
function mustVisitOf(places, mustVisitIds, ctx, startAt, from) {
  const byId = new Map(places.map((p) => [p.id, p]));
  const done = new Set([...(from?.visitedIds ?? []), ...(from ? [from.placeId] : [])]);
  const ids = [...new Set(Array.isArray(mustVisitIds) ? mustVisitIds : [])].filter((id) => byId.has(id) && !done.has(id));
  const active = new Set();
  const fallback = new Set();
  const reasons = new Map();
  for (const id of ids) {
    const place = byId.get(id);
    const open = place.status === 'closed_permanently' ? [] : ctx.slots.filter((slot) => opensInSlot(place, slot, ctx, startAt));
    if (!open.length) {
      reasons.set(id, UNPLACED_REASONS.closed);
      continue;
    }
    active.add(id);
    if (!open.some((slot) => matchKind(place, slot.kinds))) fallback.add(id);
  }
  return { ids, active, fallback, reasons };
}

// Leaving day after a night: nothing after lunch (ăn trưa → lên tàu), so its later slots are not used at all.
function usableSlots(rhythm) {
  const lunch = rhythm.slots.findIndex((s) => s.day === rhythm.leavingDay && s.afterCheckout);
  return lunch < 0 ? rhythm.slots : rhythm.slots.filter((s, i) => s.day !== rhythm.leavingDay || i <= lunch);
}

// One beam search; returns every finished state.
function search(places, pool, rhythm, startAt, from, ctx, beamWidth) {
  const maxIterations = ctx.slots.reduce((n, s) => n + s.repeat, 0) + 1;
  let beam = [initialState(places, rhythm, startAt, from)];
  const finished = [];
  for (let i = 0; i < maxIterations && beam.length; i++) {
    const expansions = [];
    for (const state of beam) {
      let found = expand(state, pool, ctx);
      // Spec 7.4 / R20: a fresh plan's first stop is open, with known hours and a verified place, whenever one
      // exists (a must-visit place with warnings only goes first when nothing warning-free can).
      if (!from && state.stops.length === 0) {
        const clean = found.filter(({ hit }) => !hit.stop.warnings.some((w) => FIRST_STOP_EXCLUDED.has(w)));
        if (clean.length) found = clean;
      }
      if (!found.length) finished.push(state);
      for (const { place, index, slot, hit, skip } of found) expansions.push(extend(state, place, index, slot, hit, skip));
    }
    beam = prune(expansions, beamWidth);
  }
  return [...finished, ...beam];
}

function initialState(places, rhythm, startAt, from) {
  const state = {
    t: startAt, last: null, visited: new Set(), keysByDay: new Map(), filledByDay: new Map(),
    cursor: 0, fills: 0, lastMealLeave: null, mainFilled: 0, mustPlaced: 0, stops: [], score: 0, skip: 0,
  };
  if (!from) return state;
  const day = rhythm.dayIndexOf(from.at);
  state.t = from.at;
  // An unknown place still counts as "somewhere": the first leg is then estimated without coordinates.
  state.last = places.find((p) => p.id === from.placeId) ?? { id: from.placeId, lat: null, lng: null };
  state.visited = new Set([...(from.visitedIds ?? []), from.placeId]);
  state.keysByDay.set(day, new Set(from.usedKeysToday ?? []));
  state.filledByDay.set(day, new Set(['breakfast'])); // already out and about: a morning drink is fine
  state.lastMealLeave = from.lastMealAt ?? null;
  return state;
}

function toPlan(state, rhythm, rank, fresh, must) {
  const days = [];
  for (const { stop, day } of state.stops) {
    if (days.at(-1)?.index !== day) days.push({ index: day, stops: [] });
    days.at(-1).stops.push(stop);
  }
  return {
    id: `plan-${rank}`,
    signature: state.signature,
    days,
    markers: planMarkers(rhythm, state.stops, { fresh }),
    mainFilled: state.mainFilled,
    mustVisit: { placed: state.mustPlaced, total: must.ids.length },
    unplaced: must.ids
      .filter((id) => !state.visited.has(id))
      .map((id) => ({ placeId: id, reason: must.reasons.get(id) ?? UNPLACED_REASONS.noSlot })),
    warningCount: state.stops.reduce((n, s) => n + s.stop.warnings.length, 0),
  };
}

/**
 * Generate up to MAX_PLANS distinct itineraries.
 * rest: the trip's stored rest (v3 schedule, v2 hotel or v1 windows; anything else = no breaks). from: continue after a place
 * ({placeId, at, visitedIds, usedKeysToday, lastMealAt}). tripStartAt: the trip's real start when re-planning
 * from a later startAt, so days, checkout and the breaks match the trip.
 * mustVisitIds (Quán muốn đến): places every plan must contain when feasible; each may take any slot of its kind
 * and may share a category on a day. Stale ids are ignored; the ones that cannot be placed are listed in
 * plan.unplaced [{placeId, reason}]. Plans rank by must-visit places placed first.
 * @returns {Array<{id, signature, days: Array<{index, stops}>, markers, mainFilled, mustVisit: {placed, total},
 *   unplaced, warningCount}>}
 */
export function generatePlans({ places, startAt, endAt, rest = {}, rng = Math.random, from = null, tripStartAt = null, mustVisitIds = [] }) {
  if (!(startAt instanceof Date) || !(endAt instanceof Date) || Number.isNaN(startAt - endAt)) {
    throw new RangeError('generatePlans: startAt and endAt must be valid Dates');
  }
  if (endAt <= startAt) throw new RangeError('generatePlans: endAt must be after startAt');

  // A re-plan keeps the whole trip's rhythm (checkout, breaks); startAt is then only the search start.
  const rhythmStart = tripStartAt && tripStartAt < startAt ? tripStartAt : startAt;
  const rhythm = buildRhythm({ startAt: rhythmStart, endAt, rest });
  const ctx = {
    slots: usableSlots(rhythm),
    rhythm,
    endAt,
    rng,
    lastDay: rhythm.lastDay,
    leavingDay: rhythm.leavingDay,
    endsDayCode: rhythm.slots.find((s) => s.afterCheckout)?.code ?? null,
    departBy: addMin(endAt, -DEPART_BUFFER_MIN),
  };
  const pool = places.filter((p) => p.status !== 'closed_permanently');
  const must = mustVisitOf(places, mustVisitIds, ctx, startAt, from);
  ctx.must = must.active;
  ctx.fallback = must.fallback;

  const finished = search(places, pool, rhythm, startAt, from, ctx, CANDIDATES);
  // Must-visit places should not depend on the seed: when the best plan misses feasible ones, search again
  // with fixed seeds, more jitter and a wider beam (bounded), and keep every result (best ones win below).
  const mostPlaced = () => Math.max(0, ...finished.map((st) => st.mustPlaced));
  for (let k = 0; k < MUST_RETRIES && mostPlaced() < must.active.size; k++) {
    // Fixed retry seeds: every seed gets at least the retries' best count.
    const retry = { ...ctx, rng: mulberry32(RETRY_SEED * (k + 1)), jitter: RETRY_JITTER };
    finished.push(...search(places, pool, rhythm, startAt, from, retry, RETRY_BEAM));
  }

  return selectDiverse(finished).map((state, i) => toPlan(state, rhythm, i + 1, !from, must));
}
