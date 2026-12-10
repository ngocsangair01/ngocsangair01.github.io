// Day rhythm (spec 2026-12-10 "Nhịp ngày" + "Lịch nghỉ"): the concrete slots of a trip, its rest breaks and the
// timeline markers. Trip day 0 runs from the arrival; day n starts at the end of the previous night's break
// (its wake-up time), or at DEFAULT_WAKE when that break is off. Uses local time (Asia/Ho_Chi_Minh).
import { SLOTS, DEFAULT_WAKE, SLOT_MIN_WINDOW_MIN, ARRIVAL_MEAL_FROM } from './config.js';
import { matchKind } from './kinds.js';
import { scheduleOf, breakIntervals, nightsBetween, wakeAfter, dateKey, breakEndAt, nextBreakStart } from './rest-schedule.js';

const MIN_MS = 60000;
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const midnight = (t, offsetDays = 0) => new Date(t.getFullYear(), t.getMonth(), t.getDate() + offsetDays);
// 'HH:MM' on the calendar day of `day` (midnight); '24:30' is 00:30 of the next day.
const timeOn = (day, hhmm) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, toMinutes(hhmm));
const maxDate = (a, b) => (a > b ? a : b);
const minDate = (a, b) => (a < b ? a : b);

export const MARKER_LABELS = {
  arrive: 'Đến nơi',
  nap: 'Nghỉ trưa',
  nap_end: 'Hết nghỉ trưa',
  night: 'Nghỉ đêm',
  wake: 'Thức dậy',
  checkout: 'Trả phòng',
  leave: 'Lên đường về',
};
// Tie order for markers at the same minute.
const MARKER_ORDER = ['arrive', 'wake', 'checkout', 'nap_end', 'leave', 'nap', 'night'];

// Arrival window cut by the breaks: never starting inside one.
function cutByBreaks(from, to, breaks) {
  let lo = from;
  let hi = to;
  for (const b of breaks) {
    if (b.from <= lo && lo < b.to) lo = b.to;
    if (lo < b.from && b.from <= hi) hi = new Date(b.from.getTime() - MIN_MS);
  }
  return [lo, hi];
}

/**
 * The trip's concrete rhythm: slots (in order, with arrival windows), active breaks, checkout, day boundaries.
 * rest: any stored version (v3 schedule, v2 hotel, v1 windows, {}), read by scheduleOf.
 * @returns {{slots, breaks, checkoutAt, startAt, endAt, lastDay, leavingDay, dayIndexOf(t), dayStarts}}
 */
export function buildRhythm({ startAt, endAt, rest }) {
  const schedule = scheduleOf(rest, startAt, endAt);
  const breaks = breakIntervals(schedule, startAt, endAt);
  const nights = nightsBetween(startAt, endAt);
  const day0 = midnight(startAt);
  const dayStarts = [startAt];
  for (let n = 1; n <= nights; n++) {
    dayStarts.push(wakeAfter(schedule, dateKey(midnight(day0, n - 1))) ?? timeOn(midnight(day0, n), DEFAULT_WAKE));
  }
  const dayIndexOf = (t) => {
    let n = 0;
    while (n + 1 < dayStarts.length && dayStarts[n + 1] <= t) n++;
    return n;
  };
  const lastDay = dayIndexOf(endAt);
  const checkoutAt = nights >= 1 && schedule.checkOut ? minDate(timeOn(midnight(endAt), schedule.checkOut), endAt) : null;

  const lateArrival = startAt.getHours() * 60 + startAt.getMinutes() >= toMinutes(ARRIVAL_MEAL_FROM);
  const slots = [];
  for (let n = 0; n <= lastDay; n++) {
    const date = midnight(day0, n);
    const dayStart = maxDate(startAt, dayStarts[n]);
    for (const spec of SLOTS) {
      const late = n === 0 && lateArrival;
      if (late && spec.skipLateArrival) continue;
      let start = late && spec.opensAtLateArrival ? startAt : maxDate(timeOn(date, spec.from), dayStart);
      // Leaving day: lunch after checkout when checkout is inside or before its window.
      if (spec.afterCheckout && n === lastDay && checkoutAt && checkoutAt <= timeOn(date, spec.to)) start = maxDate(start, checkoutAt);
      const [from, to] = cutByBreaks(start, minDate(timeOn(date, spec.to), endAt), breaks);
      if ((to - from) / MIN_MS < SLOT_MIN_WINDOW_MIN) continue;
      slots.push({ ...spec, kinds: [...spec.kinds], day: n, from, to });
    }
  }
  // The leaving day after a night ends with lunch (ăn trưa → lên tàu); a day trip keeps its evening.
  const leavingDay = lastDay >= 1 ? lastDay : null;
  return { slots, breaks, checkoutAt, startAt, endAt, lastDay, leavingDay, dayIndexOf, dayStarts };
}

/** End of the active break containing t, or null (a stop never starts inside one). */
export const restEndIn = (rhythm, t) => breakEndAt(rhythm.breaks, t);

/** Start of the next active break after t, or null (a stay is cut there). */
export const restStartAfter = (rhythm, t) => nextBreakStart(rhythm.breaks, t);

/**
 * Timeline markers ({at, kind, label, day}) of one plan: arrival, each active break (Nghỉ trưa / Hết nghỉ trưa,
 * Nghỉ đêm / Thức dậy), Trả phòng and Lên đường về. fresh: the plan starts at the arrival (a re-planned tail
 * has no arrival marker). An end that falls after Giờ về is not shown.
 */
export function planMarkers(rhythm, stops, { fresh = true } = {}) {
  const out = [];
  const add = (at, kind) => out.push({ at, kind, label: MARKER_LABELS[kind], day: rhythm.dayIndexOf(at) });
  if (fresh) add(rhythm.startAt, 'arrive');
  for (const b of rhythm.breaks) {
    add(b.from, b.kind === 'lunch' ? 'nap' : 'night');
    if (b.fullTo <= rhythm.endAt) add(b.to, b.kind === 'lunch' ? 'nap_end' : 'wake');
  }
  if (rhythm.checkoutAt) add(rhythm.checkoutAt, 'checkout');
  add(rhythm.endAt, 'leave');
  return out.sort((a, b) => a.at - b.at || MARKER_ORDER.indexOf(a.kind) - MARKER_ORDER.indexOf(b.kind));
}

/**
 * The slot to suggest for at `t`: the first one whose window has not ended, skipping a single-stop slot
 * that is already running and that `lastPlace` could have served. null when nothing is left.
 */
export function nextSlot(rhythm, t, lastPlace) {
  for (const slot of rhythm.slots) {
    if (slot.to < t) continue;
    if (slot.from <= t && slot.repeat === 1 && lastPlace && matchKind(lastPlace, slot.kinds)) continue;
    return slot;
  }
  return null;
}
