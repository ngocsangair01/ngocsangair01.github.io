// Saved itineraries (spec 2026-12-11): small pure helpers shared by the list, detail and plan screens.
import { fmtDayDate, fmtTime } from './format.js';
import { tripNameOrDefault } from '../data/local-trips-repository.js';
import { buildRhythm, planMarkers } from '../domain/day-rhythm.js';
import { travelMinutes } from '../domain/geo.js';
import { validateSetup } from './setup-view.js';

const STATUS_LABELS = { planned: 'Đã lưu', active: 'Đang đi', done: 'Đã xong', abandoned: 'Đã bỏ' };
const ACTIONS = { planned: ['view', 'edit', 'start', 'delete'], active: ['view'], done: ['view', 'delete'], abandoned: ['view', 'delete'] };

export const statusLabel = (status) => STATUS_LABELS[status] ?? String(status);

/** Buttons of a list card: view; planned adds edit / start / delete; done / abandoned add delete. */
export const cardActions = (status) => ACTIONS[status] ?? ['view'];

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => (d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : String(d ?? ''));

/** Itinerary editor: Lưu is only possible with a valid setup; error is the setup's message (or null). */
export function editSaveState(setup) {
  const error = validateSetup(setup) || null;
  return { canSave: !error, error };
}

/** 'Chuyến dd/mm' from the start (Date, or ISO string with its local date). */
export const defaultTripName = (startAt) => tripNameOrDefault('', isoOf(startAt));

/** 'T6 11/12 09:30 → T7 12/12 15:00'. */
export function tripDateRange({ startAt, endAt }) {
  const s = new Date(startAt);
  const e = new Date(endAt);
  return `${fmtDayDate(s)} ${fmtTime(s)} → ${fmtDayDate(e)} ${fmtTime(e)}`;
}

/**
 * "Lưu lịch trình" on a suggested plan: askName(default) -> string or null (cancelled). Saves the plan's stops
 * with the setup's trip input ({startAt, endAt, rest}). Returns trips.save's result, or null when cancelled.
 */
export async function savePlanAsItinerary({ trips, plan, input, askName }) {
  const fallback = defaultTripName(input.startAt);
  const answer = await askName(fallback);
  if (answer === null || answer === undefined) return null;
  const name = String(answer).trim() || fallback;
  return trips.save({ name, startAt: input.startAt, endAt: input.endAt, rest: input.rest, stops: plan.days.flatMap((d) => d.stops) });
}

const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);

/**
 * A saved trip and its stop rows as a plan-like {days, markers} for the timeline (days and markers by rhythm;
 * travel between stops of a day from byId's coordinates when given).
 */
export function tripAsPlan(trip, stopRows, byId = new Map()) {
  const startAt = new Date(trip.startAt);
  const endAt = new Date(trip.endAt);
  const rest = trip.restWindows && typeof trip.restWindows === 'object' ? trip.restWindows : {};
  const rhythm = buildRhythm({ startAt, endAt, rest });
  const must = new Set(Array.isArray(rest.mustVisit) ? rest.mustVisit : []);
  const days = [];
  for (const row of [...stopRows].sort((a, b) => a.seq - b.seq)) {
    const arriveAt = new Date(row.plannedArrive);
    const stop = { placeId: row.placeId, arriveAt, leaveAt: new Date(row.plannedLeave), travelMin: 0, warnings: [], ...(must.has(row.placeId) ? { mustVisit: true } : {}) };
    const index = rhythm.dayIndexOf(arriveAt);
    if (days.at(-1)?.index !== index) days.push({ index, stops: [] });
    const prev = days.at(-1).stops.at(-1);
    if (prev) stop.travelMin = travelMinutes(coords(byId.get(prev.placeId)), coords(byId.get(row.placeId))).minutes;
    days.at(-1).stops.push(stop);
  }
  return { days, markers: planMarkers(rhythm, days.flatMap((d) => d.stops)) };
}
