// Day rhythm (spec 2026-12-10 "Nhịp ngày"): the concrete slots of a trip, the hotel rest periods and the
// timeline markers. Trip day 0 runs from the arrival to the wake-up time of the next calendar day; every
// later day runs from its wake-up time to the next one. Uses local time (Asia/Ho_Chi_Minh).
import { SLOTS, DEFAULT_HOTEL, REST_END, SLOT_MIN_WINDOW_MIN, ARRIVAL_MEAL_FROM } from './config.js';
import { matchKind } from './kinds.js';

const MIN_MS = 60000;
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const midnight = (t, offsetDays = 0) => new Date(t.getFullYear(), t.getMonth(), t.getDate() + offsetDays);
// 'HH:MM' on the calendar day of `day` (midnight); '24:30' is 00:30 of the next day.
const timeOn = (day, hhmm) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, toMinutes(hhmm));
const maxDate = (a, b) => (a > b ? a : b);
const minDate = (a, b) => (a < b ? a : b);
const HHMM_RE = /^\d{2}:\d{2}$/;
const validTime = (v, fallback) => (typeof v === 'string' && HHMM_RE.test(v) ? v : fallback);

export const MARKER_LABELS = {
  arrive: 'Đến nơi',
  checkin: 'Nhận phòng & nghỉ',
  checkin_only: 'Nhận phòng',
  rest: 'Về phòng nghỉ',
  rest_end: 'Hết giờ nghỉ',
  checkout: 'Trả phòng',
  sleep: 'Về ngủ',
  leave: 'Lên đường về',
};
// Tie order for markers at the same minute.
const MARKER_ORDER = ['arrive', 'checkout', 'leave', 'sleep', 'checkin', 'rest', 'rest_end'];

/**
 * Hotel settings from a trip's rest value. v2 ({v: 2, checkIn, checkOut, wake}) has a hotel; anything else
 * (v1 {lunch, night}, {}, null) has none and uses the default wake-up time for day boundaries.
 */
export function hotelOf(rest) {
  const v2 = rest && typeof rest === 'object' && rest.v === 2;
  return {
    hotel: Boolean(v2),
    checkIn: validTime(v2 && rest.checkIn, DEFAULT_HOTEL.checkIn),
    checkOut: validTime(v2 && rest.checkOut, DEFAULT_HOTEL.checkOut),
    wake: validTime(v2 && rest.wake, DEFAULT_HOTEL.wake),
  };
}

// Hotel check-in / checkout and the afternoon rests. Only a trip that spans a night has a hotel.
function hotelPlan(settings, startAt, endAt, lastDay, day0) {
  const none = { checkinAt: null, checkoutAt: null, naps: [] };
  if (!settings.hotel || lastDay < 1) return none;
  const naps = [];
  const c0 = timeOn(day0, settings.checkIn);
  const end0 = timeOn(day0, REST_END);
  let checkinAt = startAt;
  if (startAt <= c0) {
    checkinAt = c0;
    if (c0 < end0) naps.push({ from: c0, to: minDate(end0, endAt), day: 0, first: true });
  }
  const checkoutAt = minDate(timeOn(midnight(day0, lastDay), settings.checkOut), endAt);
  if (checkoutAt <= checkinAt || checkinAt >= endAt) return none;
  for (let n = 1; n <= lastDay; n++) {
    const from = timeOn(midnight(day0, n), settings.checkIn);
    const to = minDate(timeOn(midnight(day0, n), REST_END), endAt);
    if (from >= checkinAt && from < checkoutAt && from < to) naps.push({ from, to, day: n, first: false });
  }
  return { checkinAt, checkoutAt, naps };
}

// Arrival window cut by the rest periods: never starting inside one.
function cutByNaps(from, to, naps) {
  let lo = from;
  let hi = to;
  for (const nap of naps) {
    if (nap.from <= lo && lo < nap.to) lo = nap.to;
    if (lo < nap.from && nap.from <= hi) hi = new Date(nap.from.getTime() - MIN_MS);
  }
  return [lo, hi];
}

/**
 * The trip's concrete rhythm: slots (in order, with arrival windows), hotel rest periods, check-in/out.
 * @returns {{slots, naps, checkinAt, checkoutAt, startAt, endAt, lastDay, dayIndexOf(t)}}
 */
export function buildRhythm({ startAt, endAt, rest }) {
  const settings = hotelOf(rest);
  const wakeMin = toMinutes(settings.wake);
  const day0 = midnight(startAt);
  const dayIndexOf = (t) => {
    const date = t.getHours() * 60 + t.getMinutes() >= wakeMin ? midnight(t) : midnight(t, -1);
    return Math.max(0, Math.round((date - day0) / (1440 * MIN_MS)));
  };
  const lastDay = dayIndexOf(endAt);
  const { checkinAt, checkoutAt, naps } = hotelPlan(settings, startAt, endAt, lastDay, day0);

  const lateArrival = startAt.getHours() * 60 + startAt.getMinutes() >= toMinutes(ARRIVAL_MEAL_FROM);
  const slots = [];
  for (let n = 0; n <= lastDay; n++) {
    const date = midnight(day0, n);
    const dayStart = n === 0 ? startAt : maxDate(startAt, timeOn(date, settings.wake));
    for (const spec of SLOTS) {
      const late = n === 0 && lateArrival;
      if (late && spec.skipLateArrival) continue;
      let start = late && spec.opensAtLateArrival ? startAt : maxDate(timeOn(date, spec.from), dayStart);
      // Leaving day: lunch after checkout when checkout is inside or before its window.
      if (spec.afterCheckout && n === lastDay && checkoutAt && checkoutAt <= timeOn(date, spec.to)) start = maxDate(start, checkoutAt);
      const [from, to] = cutByNaps(start, minDate(timeOn(date, spec.to), endAt), naps);
      if ((to - from) / MIN_MS < SLOT_MIN_WINDOW_MIN) continue;
      slots.push({ ...spec, kinds: [...spec.kinds], day: n, from, to });
    }
  }
  // The leaving day after a night ends with lunch (ăn trưa → lên tàu); a day trip keeps its evening.
  const leavingDay = lastDay >= 1 ? lastDay : null;
  return { slots, naps, checkinAt, checkoutAt, startAt, endAt, lastDay, leavingDay, dayIndexOf };
}

/** End of the hotel rest containing t, or null (a stop never starts inside one). */
export function napEndAt(rhythm, t) {
  return rhythm.naps.find((nap) => nap.from <= t && t < nap.to)?.to ?? null;
}

/**
 * Timeline markers ({at, kind, label, day}) of one plan. stops: [{stop, day}] in order. fresh: the plan starts at the arrival
 * (a re-planned tail has no arrival or check-in marker).
 */
export function planMarkers(rhythm, stops, { fresh = true } = {}) {
  const out = [];
  const add = (at, kind, labelKey = kind, day = rhythm.dayIndexOf(at)) => out.push({ at, kind, label: MARKER_LABELS[labelKey], day });
  if (fresh) add(rhythm.startAt, 'arrive');
  if (fresh && rhythm.checkinAt) add(rhythm.checkinAt, 'checkin', rhythm.naps[0]?.first ? 'checkin' : 'checkin_only');
  for (const nap of rhythm.naps) {
    if (!nap.first) add(nap.from, 'rest');
    add(nap.to, 'rest_end');
  }
  if (rhythm.checkoutAt) add(rhythm.checkoutAt, 'checkout');
  const lastLeaveByDay = new Map();
  for (const { stop, day } of stops) lastLeaveByDay.set(day, stop.leaveAt);
  for (const [day, leaveAt] of lastLeaveByDay) if (day < rhythm.lastDay) add(leaveAt, 'sleep', 'sleep', day);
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
