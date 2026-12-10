// Pure display helpers shared by the views. Times use local getters (app timezone Asia/Ho_Chi_Minh).
const pad = (n) => String(n).padStart(2, '0');
const DAY_MIN = 1440;
const MIN_MS = 60000;

/** Date -> 'HH:MM'. */
export const fmtTime = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

const fmtMinuteOfDay = (m) => `${pad(Math.floor((m % DAY_MIN) / 60))}:${pad(m % 60)}`;

const fmtInterval = ([open, close]) => `${fmtMinuteOfDay(open)}–${fmtMinuteOfDay(close)}`;

/**
 * Hours -> 'Mở cả ngày' | 'Chưa rõ giờ' | yesterday's overnight interval while `date` is still inside it
 * | the intervals of `date`'s weekday joined with ' & '.
 */
export function fmtHours(hours, date = new Date()) {
  if (hours?.kind === 'always') return 'Mở cả ngày';
  if (hours?.kind !== 'weekly') return 'Chưa rõ giờ';
  const m = date.getHours() * 60 + date.getMinutes();
  const spill = (hours.days[(date.getDay() + 6) % 7] ?? []).find(([open, close]) => m >= open - DAY_MIN && m < close - DAY_MIN);
  if (spill) return fmtInterval(spill);
  const today = hours.days[date.getDay()] ?? [];
  if (!today.length) return 'Nghỉ hôm nay';
  return today.map(fmtInterval).join(' & ');
}

/** VND amount -> '120k' or '1,5tr'. */
export function fmtMoney(amount) {
  if (amount < 1e6) return `${Math.round(amount / 1000)}k`;
  return `${String(Math.round(amount / 1e5) / 10).replace('.', ',')}tr`;
}

/** Minutes until close -> 'còn 3h 10p' | 'còn 3h' | 'còn 45p'. */
export function fmtUntilClose(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `còn ${m}p`;
  return m ? `còn ${h}h ${m}p` : `còn ${h}h`;
}

const BADGES = {
  near_close: { icon: '🟠', text: 'Sắp đóng' },
  closes_during: { icon: '🔴', text: 'Đóng khi đang ở' },
  unknown_hours: { icon: '⚪', text: 'Chưa rõ giờ' },
  unverified: { icon: '⚪', text: 'Chưa chắc đúng quán' },
  no_coords: { icon: '⚪', text: 'Không có vị trí' },
};

const ORANGE = new Set(['near_close', 'closes_during']);

/** Plan -> {orange: near_close + closes_during, other: every other warning} for the plan-card badges. */
export function warningCounts(plan) {
  const counts = { orange: 0, other: 0 };
  for (const day of plan.days) {
    for (const stop of day.stops) for (const w of stop.warnings) counts[ORANGE.has(w) ? 'orange' : 'other']++;
  }
  return counts;
}

/** Planner warning code -> {icon, text}. */
export const warningBadge = (code) => BADGES[code] ?? { icon: '⚪', text: code };

/** The sheet's map link when it is http(s); otherwise a Google Maps search for the address (spec 8). */
export function mapHref(place) {
  if (place.mapUrl && /^https?:\/\//i.test(place.mapUrl)) return place.mapUrl;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.address}, Hải Phòng`)}`;
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Minutes of [from, to) covered by a daily rest window {start, end} (end <= start crosses midnight).
function restOverlapMin(window, from, to) {
  if (!window || to <= from) return 0;
  const start = toMinutes(window.start);
  let end = toMinutes(window.end);
  if (end <= start) end += DAY_MIN;
  let total = 0;
  for (let day = new Date(from.getFullYear(), from.getMonth(), from.getDate() - 1); day < to; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
    const lo = Math.max(day.getTime() + start * MIN_MS, from.getTime());
    const hi = Math.min(day.getTime() + end * MIN_MS, to.getTime());
    if (hi > lo) total += (hi - lo) / MIN_MS;
  }
  return Math.round(total);
}

// The non-travel part of the gap before `stop`: [prev.leaveAt, arriveAt - travelMin).
const gapOf = (prev, stop) => [prev.leaveAt, new Date(stop.arriveAt.getTime() - stop.travelMin * MIN_MS)];

/**
 * Free minutes before `stop` (ruling R17): arriveAt - prev.leaveAt - travelMin, minus the minutes of that
 * gap covered by the lunch/night rest windows. (stop.waitMin only counts opening waits, so it is not used.)
 */
export function idleMinutes(prev, stop, rest = {}) {
  const [from, to] = gapOf(prev, stop);
  const rested = restOverlapMin(rest?.lunch, from, to) + restOverlapMin(rest?.night, from, to);
  return Math.max(0, Math.round((to - from) / MIN_MS) - rested);
}

/** Rest windows ('lunch', 'night') that overlap the gap before `stop`. */
export function restsDuring(prev, stop, rest = {}) {
  const [from, to] = gapOf(prev, stop);
  return ['lunch', 'night'].filter((key) => restOverlapMin(rest?.[key], from, to) > 0);
}

/** Plan -> [{day (1-based), chain: 'A → B', count}] using each place's diversityLabel. */
export const dayChains = (plan, placesById) =>
  plan.days.map(({ index, stops }) => ({
    day: index + 1,
    chain: stops.map((s) => placesById.get(s.placeId)?.diversityLabel ?? '?').join(' → '),
    count: stops.length,
  }));

const normCat = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
const CATEGORY_EMOJI = {
  [normCat('Bánh mì')]: '🥖',
  [normCat('Bún')]: '🍜',
  [normCat('Bánh đa')]: '🦀',
  [normCat('Nem')]: '🥢',
  [normCat('Bánh bèo')]: '🍡',
  [normCat('Nước')]: '🧋',
};
const FUN_EMOJI = '🎆';
const OTHER_EMOJI = '🍢';

/**
 * Place (+ the kind a stop was matched through) -> emoji. Fun (Vui chơi) wins; without a stop kind the
 * place's primary kind decides that. Otherwise the category, with 🍢 for Khác and anything unknown.
 */
export function placeEmoji(place, kind = place?.kinds?.[0]) {
  if (kind === 'fun') return FUN_EMOJI;
  return CATEGORY_EMOJI[normCat(place?.category)] ?? OTHER_EMOJI;
}

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** Date -> 'T6 11/12' (Vietnamese weekday, day/month). */
export const fmtDayDate = (date) => `${WEEKDAYS[date.getDay()]} ${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;

/** Plan -> [{day (1-based), emojis, count, travelMin}] for the plan-list cards. */
export const planDaySummaries = (plan, placesById) =>
  plan.days.map(({ index, stops }) => ({
    day: index + 1,
    emojis: stops.map((s) => placeEmoji(placesById.get(s.placeId), s.kind)).join(' '),
    count: stops.length,
    travelMin: stops.reduce((sum, s) => sum + (s.travelMin || 0), 0),
  }));
