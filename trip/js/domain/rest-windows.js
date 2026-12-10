// Rest-window and trip-day math. Rest windows ({start:'HH:MM', end:'HH:MM'}) repeat daily;
// end <= start means the window runs past midnight. Uses local time (Asia/Ho_Chi_Minh).
import { DAY_BOUNDARY, DEFAULT_WAKE } from './config.js';

const MIN_MS = 60000;
const DAY_MIN = 1440;

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const midnight = (t, offsetDays = 0) => new Date(t.getFullYear(), t.getMonth(), t.getDate() + offsetDays);
const addMin = (t, min) => new Date(t.getTime() + min * MIN_MS);

const windowsOf = (rest) => [rest?.lunch, rest?.night].filter(Boolean);

// Concrete [start, end) intervals of every window starting yesterday, today or tomorrow.
function intervalsAround(rest, t) {
  const out = [];
  for (const w of windowsOf(rest)) {
    const s = toMinutes(w.start);
    let e = toMinutes(w.end);
    if (e <= s) e += DAY_MIN;
    for (let d = -1; d <= 1; d++) {
      const base = midnight(t, d);
      out.push([addMin(base, s), addMin(base, e)]);
    }
  }
  return out;
}

/** End of the rest window containing t, or null when t is outside every rest window. */
export function restEndAt(rest, t) {
  let end = null;
  for (const [s, e] of intervalsAround(rest, t)) {
    if (s <= t && t < e && (!end || e > end)) end = e;
  }
  return end;
}

/** Earliest rest-window start strictly after t, or null when there is no rest. */
export function nextRestStart(rest, t) {
  let next = null;
  for (const [s] of intervalsAround(rest, t)) {
    if (s > t && (!next || s < next)) next = s;
  }
  return next;
}

// v1 rest: the night-rest end; v2 rest ({v: 2, wake}): the wake-up time; v3 rest: the first active night break's
// end (DEFAULT_WAKE when none); otherwise DAY_BOUNDARY. v2/v3 have no daily windows here: their breaks depend on
// the trip dates (see rest-schedule.js / day-rhythm.js).
const HHMM_RE = /^\d{2}:\d{2}$/;
const boundaryMin = (rest) => {
  if (rest?.night) return toMinutes(rest.night.end);
  if (rest?.v === 2 && HHMM_RE.test(rest.wake ?? '')) return toMinutes(rest.wake);
  if (rest?.v === 3) {
    const night = (Array.isArray(rest.breaks) ? rest.breaks : []).find((b) => b?.kind === 'night' && b.on && HHMM_RE.test(b.end ?? ''));
    return toMinutes(night ? night.end : DEFAULT_WAKE);
  }
  return toMinutes(DAY_BOUNDARY);
};

/** Trip-day key ('YYYY-MM-DD'): calendar date of (t - boundary). Boundary = night-rest end, v2 wake, else DAY_BOUNDARY. */
export function dayKeyOf(rest, t) {
  const d = addMin(t, -boundaryMin(rest));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Start of the trip day after the one containing t. */
export function nextDayStart(rest, t) {
  const shifted = addMin(t, -boundaryMin(rest));
  return addMin(midnight(shifted, 1), boundaryMin(rest));
}

/** Whole days between two day keys (b - a). */
export function dayDiff(a, b) {
  const utc = (k) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));
  return Math.round((utc(b) - utc(a)) / (DAY_MIN * MIN_MS));
}
