// Editing a saved itinerary (spec 2026-12-11, #/itinerary/:id/edit): stops grouped by trip day, moved,
// added, removed and re-timed. A user-set arrival is kept as an anchor; every other stop starts at its saved
// time or later, never before the previous stop's leave + travel; stays follow `Ở lại` like the planner.
// Warnings (not blocking): closed on arrival, stay meets an active break, leaving after Giờ về, a typed time
// overlapping the previous stop (kept as typed), arriving before Giờ đến.
import { DEFAULT_STAY_MIN } from './config.js';
import { isOpenAt } from './opening-hours.js';
import { travelMinutes } from './geo.js';
import { buildRhythm } from './day-rhythm.js';

const MIN_MS = 60000;
const DAY_BOUNDARY_MIN = 5 * 60; // an arrival typed before 05:00 is the night after the trip day
const HHMM_RE = /^\d{2}:\d{2}$/;
const coords = (p) => (p && p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);
const addMin = (t, m) => new Date(t.getTime() + m * MIN_MS);
const maxDate = (a, b) => (a > b ? a : b);
const midnight = (t, days = 0) => new Date(t.getFullYear(), t.getMonth(), t.getDate() + days);

export const EDIT_WARNINGS = {
  closed: 'Đóng cửa lúc đến',
  in_break: 'Trong giờ nghỉ',
  after_end: 'Sau giờ về',
  overlap: 'Trùng giờ với điểm trước',
  before_start: 'Trước giờ đến',
};

/**
 * createEditor({places, name, startAt, endAt, rest, stops: [{placeId, arriveAt, leaveAt}]}).
 * Keys identify stops across edits. view() -> {days: [{index, date, stops: [{key, placeId, place, arriveAt,
 * leaveAt, anchored, warnings}]}], warningCount}.
 */
export function createEditor({ places, name = '', startAt, endAt, rest = {}, stops = [] }) {
  const byId = places instanceof Map ? places : new Map(places.map((p) => [p.id, p]));
  let trip = { name, startAt, endAt, rest };
  let rhythm = buildRhythm(trip);
  let nextKey = 1;
  // Each item: {key, placeId, day, plannedAt (Date|null: saved/generated arrival), anchor ('HH:MM'|null)}.
  let items = [];

  const lastDay = () => rhythm.lastDay;
  const fromStops = (list) =>
    list.map((st) => ({ key: nextKey++, placeId: st.placeId, day: Math.min(rhythm.dayIndexOf(st.arriveAt), lastDay()), plannedAt: st.arriveAt, anchor: null }));
  items = fromStops(stops);

  const dayStart = (n) => (n === 0 ? trip.startAt : rhythm.dayStarts[n] ?? midnight(trip.startAt, n));
  const anchorAt = (n, hhmm) => {
    const min = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    const date = midnight(trip.startAt, n + (min < DAY_BOUNDARY_MIN ? 1 : 0));
    return addMin(date, min);
  };
  const ordered = () => [...items].sort((a, b) => a.day - b.day); // stable: keeps order inside a day

  function compute() {
    const days = [];
    for (let n = 0; n <= lastDay(); n++) days.push({ index: n, date: midnight(trip.startAt, n), stops: [] });
    let warningCount = 0;
    for (const day of days) {
      let prev = null;
      for (const it of items.filter((x) => x.day === day.index)) {
        const place = byId.get(it.placeId) ?? null;
        const earliest = prev ? addMin(prev.leaveAt, travelMinutes(coords(prev.place), coords(place)).minutes) : dayStart(day.index);
        let arriveAt;
        if (it.anchor) arriveAt = anchorAt(day.index, it.anchor);
        else if (it.plannedAt && rhythm.dayIndexOf(it.plannedAt) === day.index) arriveAt = maxDate(it.plannedAt, earliest);
        else arriveAt = earliest;
        const leaveAt = addMin(arriveAt, place?.stayMinutes ?? DEFAULT_STAY_MIN);
        const warnings = [];
        // No hours = unknown, like the planner (isOpenAt -> null).
        if (place?.hours && isOpenAt(place.hours, arriveAt) === false) warnings.push('closed');
        if (rhythm.breaks.some((b) => b.from < leaveAt && arriveAt < b.to)) warnings.push('in_break');
        if (leaveAt > trip.endAt) warnings.push('after_end');
        if (prev && arriveAt < earliest) warnings.push('overlap');
        if (arriveAt < trip.startAt) warnings.push('before_start');
        warningCount += warnings.length;
        const stop = { key: it.key, placeId: it.placeId, place, arriveAt, leaveAt, anchored: Boolean(it.anchor), warnings };
        day.stops.push(stop);
        prev = stop;
      }
    }
    return { days, warningCount };
  }

  const find = (key) => {
    const it = items.find((x) => x.key === key);
    if (!it) throw new RangeError(`itinerary editor: unknown stop ${key}`);
    return it;
  };
  const snapshot = () => JSON.stringify(toSaveInput());
  let saved = null;

  function toSaveInput() {
    const { days } = compute();
    return {
      name: trip.name,
      startAt: trip.startAt,
      endAt: trip.endAt,
      rest: trip.rest,
      stops: days.flatMap((d) => d.stops.map((st) => ({ placeId: st.placeId, arriveAt: st.arriveAt, leaveAt: st.leaveAt }))),
    };
  }

  // Swap two items' positions inside one day; the time slots stay where they were.
  function swap(a, b) {
    const ia = items.indexOf(a);
    const ib = items.indexOf(b);
    [items[ia], items[ib]] = [items[ib], items[ia]];
    [a.plannedAt, b.plannedAt] = [b.plannedAt, a.plannedAt];
  }

  const editor = {
    view: compute,
    toSaveInput,
    isDirty: () => snapshot() !== saved,
    markSaved() {
      saved = snapshot();
    },
    setName(value) {
      trip = { ...trip, name: String(value ?? '') };
    },
    /** New Giờ đến / Giờ về / rest: days are rebuilt; stops on a day that no longer exists go to the last day. */
    setTrip({ startAt: s, endAt: e, rest: r }) {
      trip = { ...trip, startAt: s, endAt: e, rest: r };
      rhythm = buildRhythm(trip);
      for (const it of items) if (it.day > lastDay()) Object.assign(it, { day: lastDay(), plannedAt: null });
      items = ordered();
    },
    /** 'HH:MM' keeps the stop at that time on its day (anchor); '' removes the anchor. */
    setArrive(key, hhmm) {
      const it = find(key);
      it.anchor = HHMM_RE.test(hhmm ?? '') ? hhmm : null;
      if (!it.anchor) return;
      // Keep the day in time order: the stop goes before the first other stop that now starts later.
      const at = anchorAt(it.day, it.anchor);
      const times = new Map(compute().days[it.day].stops.map((st) => [st.key, st.arriveAt]));
      items.splice(items.indexOf(it), 1);
      const later = items.find((x) => x.day === it.day && times.get(x.key) > at);
      const before = later ? items.indexOf(later) : items.filter((x) => x.day <= it.day).length;
      items.splice(before, 0, it);
    },
    moveUp(key) {
      const it = find(key);
      const same = items.filter((x) => x.day === it.day);
      const i = same.indexOf(it);
      if (i > 0) return swap(it, same[i - 1]);
      if (it.day === 0) return;
      // First of its day -> last of the previous day.
      items.splice(items.indexOf(it), 1);
      Object.assign(it, { day: it.day - 1, plannedAt: null });
      const before = items.filter((x) => x.day <= it.day).length;
      items.splice(before, 0, it);
      items = ordered();
    },
    moveDown(key) {
      const it = find(key);
      const same = items.filter((x) => x.day === it.day);
      const i = same.indexOf(it);
      if (i < same.length - 1) return swap(it, same[i + 1]);
      if (it.day === lastDay()) return;
      // Last of its day -> first of the next day.
      items.splice(items.indexOf(it), 1);
      Object.assign(it, { day: it.day + 1, plannedAt: null });
      const before = items.filter((x) => x.day < it.day).length;
      items.splice(before, 0, it);
      items = ordered();
    },
    remove(key) {
      items = items.filter((x) => x !== find(key));
    },
    /** Appends a place to trip day `day` (after its last stop). */
    add(day, placeId) {
      if (!byId.has(placeId)) throw new RangeError(`itinerary editor: unknown place ${placeId}`);
      if (!(Number.isInteger(day) && day >= 0 && day <= lastDay())) throw new RangeError(`itinerary editor: no day ${day}`);
      const it = { key: nextKey++, placeId, day, plannedAt: null, anchor: null };
      const before = items.filter((x) => x.day <= day).length;
      items.splice(before, 0, it);
      return it.key;
    },
    /** Every stop replaced by generated ones ([{placeId, arriveAt, leaveAt}]), e.g. a plan from "Gợi ý lại". */
    replaceStops(stopsIn) {
      items = fromStops(stopsIn);
      items = ordered();
    },
  };
  editor.markSaved();
  return editor;
}
