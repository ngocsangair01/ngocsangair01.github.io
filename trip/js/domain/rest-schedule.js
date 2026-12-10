// Rest schedule (spec update "Lịch nghỉ"): per-night break rows (nghỉ trưa / nghỉ đêm) and checkout, read from
// any stored rest version, and turned into concrete [from, to) intervals for one trip. Local time.
import { DEFAULT_BREAKS, DEFAULT_CHECKOUT } from './config.js';

const MIN_MS = 60000;
const DAY_MS = 1440 * MIN_MS;
const HHMM_RE = /^\d{2}:\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ['lunch', 'night'];
const NOON = 12 * 60; // a night break starting before noon starts after midnight (next calendar day)

const pad = (n) => String(n).padStart(2, '0');
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const midnight = (t, offsetDays = 0) => new Date(t.getFullYear(), t.getMonth(), t.getDate() + offsetDays);
const validTime = (v) => typeof v === 'string' && HHMM_RE.test(v);

/** Date -> 'YYYY-MM-DD' (local). */
export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = (key) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));

/** Row key used to keep user edits: 'lunch:YYYY-MM-DD' / 'night:YYYY-MM-DD'. */
export const breakKey = (kind, date) => `${kind}:${date}`;

/** Calendar nights between arrival and leave (0 for a same-day trip). */
export function nightsBetween(startAt, endAt) {
  if (!(startAt instanceof Date) || !(endAt instanceof Date) || !(endAt > startAt)) return 0;
  return Math.max(0, Math.round((midnight(endAt) - midnight(startAt)) / DAY_MS));
}

/** Default rows: for each night i (date = arrival + i) a lunch row then a night row; the leaving day has none. */
export function defaultBreaks(startAt, endAt, { lunch = DEFAULT_BREAKS.lunch, night = DEFAULT_BREAKS.night, lunchOn = true, nightOn = true } = {}) {
  const out = [];
  for (let i = 0; i < nightsBetween(startAt, endAt); i++) {
    const date = dateKey(midnight(startAt, i));
    out.push({ kind: 'lunch', date, on: lunchOn, start: lunch.start, end: lunch.end });
    out.push({ kind: 'night', date, on: nightOn, start: night.start, end: night.end });
  }
  return out;
}

/** Rows with user edits ({[key]: {on, start, end}}) applied by key; edits for other dates are ignored. */
export const applyEdits = (rows, edits = {}) =>
  rows.map((row) => {
    const edit = edits?.[breakKey(row.kind, row.date)];
    return edit && typeof edit === 'object' ? { ...row, on: Boolean(edit.on), start: String(edit.start ?? ''), end: String(edit.end ?? '') } : row;
  });

const validRow = (b) => b && KINDS.includes(b.kind) && DATE_RE.test(b.date ?? '') && validTime(b.start) && validTime(b.end);

/**
 * Any stored rest -> {checkOut, breaks} for a trip.
 * v3 {checkOut, breaks}: kept (invalid rows dropped). v2 {checkIn, checkOut, wake}: default rows with the lunch
 * break starting at check-in and the night break ending at wake-up. v1 {lunch?, night?} daily windows: rows with
 * the v1 times on every night-day (a missing window gives an off row); no checkout. Anything else: nothing.
 */
export function scheduleOf(rest, startAt, endAt) {
  if (!rest || typeof rest !== 'object') return { checkOut: null, breaks: [] };
  if (rest.v === 3) {
    const breaks = (Array.isArray(rest.breaks) ? rest.breaks : []).filter(validRow).map(({ kind, date, on, start, end }) => ({ kind, date, on: Boolean(on), start, end }));
    return { checkOut: validTime(rest.checkOut) ? rest.checkOut : null, breaks };
  }
  if (rest.v === 2) {
    const lunch = { start: validTime(rest.checkIn) ? rest.checkIn : DEFAULT_BREAKS.lunch.start, end: DEFAULT_BREAKS.lunch.end };
    const night = { start: DEFAULT_BREAKS.night.start, end: validTime(rest.wake) ? rest.wake : DEFAULT_BREAKS.night.end };
    return { checkOut: validTime(rest.checkOut) ? rest.checkOut : DEFAULT_CHECKOUT, breaks: defaultBreaks(startAt, endAt, { lunch, night }) };
  }
  const window = (w) => (w && validTime(w.start) && validTime(w.end) ? { start: w.start, end: w.end } : null);
  const lunch = window(rest.lunch);
  const night = window(rest.night);
  if (!lunch && !night) return { checkOut: null, breaks: [] };
  return {
    checkOut: null,
    breaks: defaultBreaks(startAt, endAt, { lunch: lunch ?? DEFAULT_BREAKS.lunch, night: night ?? DEFAULT_BREAKS.night, lunchOn: Boolean(lunch), nightOn: Boolean(night) }),
  };
}

/** Unclipped [from, to) of a row: lunch on its date; night from its start (after midnight if before noon) to its end. */
function spanOf(row) {
  const day = parseDate(row.date);
  const s = toMinutes(row.start);
  const from = new Date(day.getTime() + (row.kind === 'night' && s < NOON ? s + 1440 : s) * MIN_MS);
  let to = new Date(day.getTime() + toMinutes(row.end) * MIN_MS);
  if (row.kind === 'night') while (to <= from) to = new Date(to.getTime() + DAY_MS);
  return { from, to };
}

/**
 * Active breaks of a schedule clipped to [startAt, endAt], in time order: [{kind, date, from, to, fullFrom, fullTo}].
 * A break that ends before the arrival is dropped (e.g. arriving 18:00 drops that day's 14:00–17:00 lunch break).
 */
export function breakIntervals(schedule, startAt, endAt) {
  const out = [];
  for (const row of schedule?.breaks ?? []) {
    if (!row.on || !validRow(row)) continue;
    const { from: fullFrom, to: fullTo } = spanOf(row);
    if (fullTo <= fullFrom) continue;
    const from = fullFrom > startAt ? fullFrom : startAt;
    const to = fullTo < endAt ? fullTo : endAt;
    if (to > from) out.push({ kind: row.kind, date: row.date, from, to, fullFrom, fullTo });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Night-break end (wake-up) of the night of `date`, unclipped, when that break is on; else null. */
export function wakeAfter(schedule, date) {
  const row = (schedule?.breaks ?? []).find((b) => b.kind === 'night' && b.date === date && b.on && validRow(b));
  return row ? spanOf(row).to : null;
}

/** End of the break containing t, or null. */
export const breakEndAt = (breaks, t) => breaks.find((b) => b.from <= t && t < b.to)?.to ?? null;

/** Earliest break start strictly after t, or null. */
export const nextBreakStart = (breaks, t) => breaks.find((b) => b.from > t)?.from ?? null;
