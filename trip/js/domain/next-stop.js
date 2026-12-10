// Next-stop ranking after finishing a place, and re-planning the rest of the trip from a chosen place.
import { NEAR_CLOSE_MIN, MEAL_GAP_MIN } from './config.js';
import { isOpenAt, plannableOpenAt, minutesUntilClose } from './opening-hours.js';
import { travelMinutes } from './geo.js';
import { generatePlans } from './planner.js';
import { buildRhythm, nextSlot, restStartAfter } from './day-rhythm.js';
import { matchKind, isFillingPlace, isMealOnly } from './kinds.js';

const MIN_MS = 60000;
const GROUP_RANK = { planned: 0, must_visit: 1, slot_match: 2, other_open: 3, other_closed: 4, same_category: 5 };
const LOOKAHEAD_MS = 24 * 60 * MIN_MS; // horizon for the next slot when the trip end is unknown

const addMin = (t, min) => new Date(t.getTime() + min * MIN_MS);
const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);
// Quán muốn đến of the trip, stored in its rest JSON (trip.rest.mustVisit).
const mustVisitOf = (rest) => new Set(Array.isArray(rest?.mustVisit) ? rest.mustVisit.filter((id) => typeof id === 'string') : []);

// Warnings for arriving at `place` at `arriveAt`, coming from `from` (null when there is no previous place).
function arrivalWarnings(place, arriveAt, from) {
  const warnings = [];
  const open = isOpenAt(place.hours, arriveAt);
  const untilClose = minutesUntilClose(place.hours, arriveAt);
  if (open !== false && untilClose !== null && untilClose <= NEAR_CLOSE_MIN) warnings.push('near_close');
  if (open === null) warnings.push('unknown_hours');
  if (place.status === 'unverified') warnings.push('unverified');
  if (from && (!coords(from) || !coords(place))) warnings.push('no_coords');
  return warnings;
}

/**
 * Every remaining place, ordered: planned next stop, open pending must-visit places (rest.mustVisit, `mustVisit`
 * flag; a same-category one stays in its group, flagged), places fitting the next slot (`Hợp khung …`), other open,
 * other closed, same category as the last place. Within a group, meal-only places arriving less than
 * MEAL_GAP_MIN after the last meal (`early`, "Hơi sớm, vừa ăn no") go after the others.
 * rest / tripStartAt / endAt locate the slots (rest breaks included); lastMealAt is the last "bữa no" end.
 */
export function rankNextStops({ places, lastPlace, now, plannedNextId, visitedIds, rest = {}, tripStartAt = null, endAt = null, lastMealAt = null }) {
  const skip = new Set([...visitedIds, lastPlace.id]);
  const must = mustVisitOf(rest);
  const until = endAt && endAt > now ? endAt : new Date(now.getTime() + LOOKAHEAD_MS);
  const start = tripStartAt && tripStartAt < now ? tripStartAt : now;
  const slot = nextSlot(buildRhythm({ startAt: start, endAt: until, rest }), now, lastPlace);
  const items = [];
  for (const place of places) {
    if (place.status === 'closed_permanently' || skip.has(place.id)) continue;
    const travelMin = travelMinutes(coords(lastPlace), coords(place)).minutes;
    const arriveAt = addMin(now, travelMin);
    const open = plannableOpenAt(place.hours, arriveAt) !== false; // R20 window
    let group;
    if (place.id === plannedNextId) group = 'planned';
    else if (place.diversityKey === lastPlace.diversityKey) group = 'same_category';
    else if (open && must.has(place.id)) group = 'must_visit';
    else if (open && slot && matchKind(place, slot.kinds)) group = 'slot_match';
    else group = open ? 'other_open' : 'other_closed';
    const early = Boolean(lastMealAt) && isMealOnly(place) && arriveAt - lastMealAt < MEAL_GAP_MIN * MIN_MS;
    const item = { place, group, travelMin, arriveAt, warnings: arrivalWarnings(place, arriveAt, lastPlace), early };
    if (group === 'slot_match') item.slotLabel = slot.label;
    if (must.has(place.id)) item.mustVisit = true;
    items.push(item);
  }
  return items.sort(
    (a, b) =>
      GROUP_RANK[a.group] - GROUP_RANK[b.group] ||
      a.early - b.early ||
      a.travelMin - b.travelMin ||
      a.place.name.localeCompare(b.place.name, 'vi'),
  );
}

export const sameCategoryPrompt = (lastPlace) =>
  `Bạn vừa sử dụng ${lastPlace.diversityLabel}, có muốn tiếp tục sử dụng?`;

// The chosen place's stop; its stay is cut at the next active break (the trip's rhythm).
function chosenStop(chosen, last, now, rhythm) {
  const travelMin = last ? travelMinutes(coords(last), coords(chosen)).minutes : 0;
  const arriveAt = addMin(now, travelMin);
  const warnings = arrivalWarnings(chosen, arriveAt, last);
  let leaveAt = addMin(arriveAt, chosen.stayMinutes);
  const restStart = restStartAfter(rhythm, arriveAt);
  if (restStart && restStart < leaveAt) leaveAt = restStart;
  const untilClose = minutesUntilClose(chosen.hours, arriveAt);
  if (untilClose !== null && addMin(arriveAt, untilClose) < leaveAt) {
    leaveAt = addMin(arriveAt, untilClose);
    warnings.push('closes_during');
  }
  return { placeId: chosen.id, arriveAt, leaveAt, travelMin, waitMin: 0, warnings };
}

/**
 * The user picked a non-planned place: the chosen place is the first stop, the rest is re-planned after it
 * with the day-rhythm planner over the trip's real rhythm (tripStartAt..endAt; now is only the search start). lastMealAt: end of the last "bữa no" before now (the chosen place counts when it is one).
 * Pending must-visit places of the trip (rest.mustVisit, not yet visited) stay required in the re-planned tail.
 * @returns {Stop[]} chosen stop followed by the top plan's remaining stops
 */
export function replanTail({ places, visitedIds, usedKeysToday, chosenPlaceId, now, endAt, rest = {}, rng = Math.random, lastMealAt = null, tripStartAt = null }) {
  const chosen = places.find((p) => p.id === chosenPlaceId);
  if (!chosen) throw new RangeError(`replanTail: unknown place ${chosenPlaceId}`);
  const last = places.find((p) => p.id === visitedIds.at(-1)) ?? null;
  const tripStart = tripStartAt && tripStartAt < now ? tripStartAt : now;
  const first = chosenStop(chosen, last, now, buildRhythm({ startAt: tripStart, endAt, rest }));
  if (mustVisitOf(rest).has(chosen.id)) first.mustVisit = true;
  let plans;
  try {
    plans = generatePlans({
      places,
      startAt: now,
      tripStartAt,
      endAt,
      rest,
      rng,
      mustVisitIds: [...mustVisitOf(rest)],
      from: {
        placeId: chosen.id,
        at: first.leaveAt,
        usedKeysToday: [...usedKeysToday, chosen.diversityKey],
        visitedIds: [...visitedIds, chosen.id],
        lastMealAt: isFillingPlace(chosen) ? first.leaveAt : lastMealAt,
      },
    });
  } catch (err) {
    if (err instanceof RangeError) return [first]; // chosen stop already reaches endAt
    throw err;
  }
  return [first, ...(plans[0]?.days.flatMap((d) => d.stops) ?? [])];
}
