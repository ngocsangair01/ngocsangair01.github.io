// Opening-hours parser. Uses local-time Date getters (app timezone is Asia/Ho_Chi_Minh).
import { UNKNOWN_HOURS_FROM_MIN, UNKNOWN_HOURS_TO_MIN } from './config.js';

const DAY_MIN = 1440;
const DAY_CODES = { T2: 1, T3: 2, T4: 3, T5: 4, T6: 5, T7: 6, CN: 0 };
const PREFIX_RE = /^(T[2-7]|CN)(?:\s*-\s*(T[2-7]|CN))?\s*:\s*/i;
const INTERVAL_RE = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/;
const CHAIN_DAYS = 2; // how many days ahead contiguous intervals are followed

const unknown = (raw) => ({ kind: 'unknown', raw });

function parseInterval(text) {
  const m = INTERVAL_RE.exec(text.trim());
  if (!m) return null;
  const open = Number(m[1]) * 60 + Number(m[2]);
  let close = Number(m[3]) * 60 + Number(m[4]);
  if (Number(m[2]) > 59 || Number(m[4]) > 59 || open > DAY_MIN) return null;
  if (close <= open) close += DAY_MIN; // runs past midnight
  return [open, close];
}

function daysInRange(from, to) {
  const out = [from];
  for (let d = from; d !== to; ) {
    d = (d + 1) % 7;
    out.push(d);
  }
  return out;
}

export function parseHours(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return unknown(raw ?? '');
  if (text.includes('Mở cả ngày')) return { kind: 'always' };
  if (text.includes('Google Maps')) return unknown(text);

  const normalized = text.replace(/[–—]/g, '-');
  const rules = [];
  for (const part of normalized.split(';')) {
    const ruleText = part.trim();
    if (!ruleText) continue;
    const prefix = PREFIX_RE.exec(ruleText);
    let days = null;
    let body = ruleText;
    if (prefix) {
      const from = DAY_CODES[prefix[1].toUpperCase()];
      const to = prefix[2] ? DAY_CODES[prefix[2].toUpperCase()] : from;
      days = daysInRange(from, to);
      body = ruleText.slice(prefix[0].length);
    }
    const intervals = body.split('&').map(parseInterval);
    if (!intervals.length || intervals.includes(null)) {
      console.warn(`opening-hours: cannot parse "${text}"`);
      return unknown(text);
    }
    rules.push({ days, intervals });
  }
  if (!rules.length) {
    console.warn(`opening-hours: cannot parse "${text}"`);
    return unknown(text);
  }

  const result = Array.from({ length: 7 }, () => []);
  const defaults = rules.filter((r) => !r.days);
  for (const rule of defaults) for (let d = 0; d < 7; d++) result[d] = rule.intervals.map((i) => [...i]);
  for (const rule of rules) {
    if (rule.days) for (const d of rule.days) result[d] = rule.intervals.map((i) => [...i]);
  }
  return { kind: 'weekly', days: result };
}

const minuteOfDay = (date) => date.getHours() * 60 + date.getMinutes();

// Intervals relative to midnight of `date`'s day, from yesterday through CHAIN_DAYS ahead.
function intervalsAround(hours, date) {
  const today = date.getDay();
  const out = [];
  for (let offset = -1; offset <= CHAIN_DAYS; offset++) {
    const dayIdx = (((today + offset) % 7) + 7) % 7;
    for (const [open, close] of hours.days[dayIdx]) out.push([open + offset * DAY_MIN, close + offset * DAY_MIN]);
  }
  return out;
}

export function isOpenAt(hours, date) {
  if (hours.kind === 'always') return true;
  if (hours.kind !== 'weekly') return null;
  const m = minuteOfDay(date);
  const today = hours.days[date.getDay()];
  const yesterday = hours.days[(date.getDay() + 6) % 7];
  return (
    today.some(([open, close]) => m >= open && m < close) ||
    yesterday.some(([open, close]) => m >= open - DAY_MIN && m < close - DAY_MIN)
  );
}

export function minutesUntilClose(hours, date) {
  if (hours.kind !== 'weekly') return null;
  const m = minuteOfDay(date);
  const intervals = intervalsAround(hours, date);
  let end = null;
  for (const [open, close] of intervals) {
    if (m >= open && m < close) end = Math.max(end ?? close, close);
  }
  if (end === null) return 0;
  // Follow intervals that start before the current end (contiguous across midnight or overlapping).
  for (let grew = true; grew; ) {
    grew = false;
    for (const [open, close] of intervals) {
      if (open <= end && close > end) {
        end = close;
        grew = true;
      }
    }
  }
  return end - m;
}

export function nextOpenAt(hours, date) {
  if (hours.kind === 'always') return new Date(date.getTime());
  if (hours.kind !== 'weekly') return null;
  if (isOpenAt(hours, date)) return new Date(date.getTime());
  const m = minuteOfDay(date);
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
    const opens = hours.days[day.getDay()].map(([open]) => open).filter((open) => offset > 0 || open > m);
    if (opens.length) {
      const open = Math.min(...opens);
      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(open / 60), open % 60);
    }
  }
  return null;
}

const inUnknownWindow = (date) => {
  const m = minuteOfDay(date);
  return m >= UNKNOWN_HOURS_FROM_MIN && m <= UNKNOWN_HOURS_TO_MIN;
};

/**
 * isOpenAt for planning (ruling R20): unknown hours stay null inside 07:00-22:00 and count as closed
 * (false) outside it.
 */
export function plannableOpenAt(hours, date) {
  const open = isOpenAt(hours, date);
  if (open !== null) return open;
  return inUnknownWindow(date) ? null : false;
}

/** nextOpenAt for planning: unknown hours "open" at the next 07:00 when outside the window. */
export function plannableNextOpenAt(hours, date) {
  if (hours.kind === 'always' || hours.kind === 'weekly') return nextOpenAt(hours, date);
  if (inUnknownWindow(date)) return new Date(date.getTime());
  const offset = minuteOfDay(date) < UNKNOWN_HOURS_FROM_MIN ? 0 : 1;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, Math.floor(UNKNOWN_HOURS_FROM_MIN / 60), UNKNOWN_HOURS_FROM_MIN % 60);
}
