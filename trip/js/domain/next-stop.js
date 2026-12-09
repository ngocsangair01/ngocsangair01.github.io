// Next-stop ranking after finishing a place, and re-planning the rest of the trip from a chosen place.
import { NEAR_CLOSE_MIN } from './config.js';
import { isOpenAt, plannableOpenAt, minutesUntilClose } from './opening-hours.js';
import { travelMinutes } from './geo.js';
import { generatePlans } from './planner.js';
import { nextRestStart } from './rest-windows.js';

const MIN_MS = 60000;
const GROUP_RANK = { planned: 0, other_open: 1, other_closed: 2, same_category: 3 };

const addMin = (t, min) => new Date(t.getTime() + min * MIN_MS);
const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);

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
 * Every remaining place, ordered: planned next stop, other open, other closed, same category as the last place.
 */
export function rankNextStops({ places, lastPlace, now, plannedNextId, visitedIds }) {
  const skip = new Set([...visitedIds, lastPlace.id]);
  const items = [];
  for (const place of places) {
    if (place.status === 'closed_permanently' || skip.has(place.id)) continue;
    const travelMin = travelMinutes(coords(lastPlace), coords(place)).minutes;
    const arriveAt = addMin(now, travelMin);
    let group;
    if (place.id === plannedNextId) group = 'planned';
    else if (place.diversityKey === lastPlace.diversityKey) group = 'same_category';
    else group = plannableOpenAt(place.hours, arriveAt) !== false ? 'other_open' : 'other_closed'; // R20 window
    items.push({ place, group, travelMin, arriveAt, warnings: arrivalWarnings(place, arriveAt, lastPlace) });
  }
  return items.sort(
    (a, b) =>
      GROUP_RANK[a.group] - GROUP_RANK[b.group] ||
      a.travelMin - b.travelMin ||
      a.place.name.localeCompare(b.place.name, 'vi'),
  );
}

export const sameCategoryPrompt = (lastPlace) =>
  `Bạn vừa sử dụng ${lastPlace.diversityLabel}, có muốn tiếp tục sử dụng?`;

function chosenStop(chosen, last, now, rest) {
  const travelMin = last ? travelMinutes(coords(last), coords(chosen)).minutes : 0;
  const arriveAt = addMin(now, travelMin);
  const warnings = arrivalWarnings(chosen, arriveAt, last);
  let leaveAt = addMin(arriveAt, chosen.stayMinutes);
  const restStart = nextRestStart(rest, arriveAt);
  if (restStart && restStart < leaveAt) leaveAt = restStart;
  const untilClose = minutesUntilClose(chosen.hours, arriveAt);
  if (untilClose !== null && addMin(arriveAt, untilClose) < leaveAt) {
    leaveAt = addMin(arriveAt, untilClose);
    warnings.push('closes_during');
  }
  return { placeId: chosen.id, arriveAt, leaveAt, travelMin, waitMin: 0, warnings };
}

/**
 * The user picked a non-planned place: the chosen place is the first stop, the rest is re-planned after it.
 * @returns {Stop[]} chosen stop followed by the top plan's remaining stops
 */
export function replanTail({ places, visitedIds, usedKeysToday, chosenPlaceId, now, endAt, rest = {}, rng = Math.random }) {
  const chosen = places.find((p) => p.id === chosenPlaceId);
  if (!chosen) throw new RangeError(`replanTail: unknown place ${chosenPlaceId}`);
  const last = places.find((p) => p.id === visitedIds.at(-1)) ?? null;
  const first = chosenStop(chosen, last, now, rest);
  let plans;
  try {
    plans = generatePlans({
      places,
      startAt: now,
      endAt,
      rest,
      rng,
      from: {
        placeId: chosen.id,
        at: first.leaveAt,
        usedKeysToday: [...usedKeysToday, chosen.diversityKey],
        visitedIds: [...visitedIds, chosen.id],
        stopsToday: usedKeysToday.length + 1,
      },
    });
  } catch (err) {
    if (err instanceof RangeError) return [first]; // chosen stop already reaches endAt
    throw err;
  }
  return [first, ...(plans[0]?.days.flatMap((d) => d.stops) ?? [])];
}
