// Pure display helpers shared by the views. Times use local getters (app timezone Asia/Ho_Chi_Minh).
const pad = (n) => String(n).padStart(2, '0');
const DAY_MIN = 1440;
const MIN_MS = 60000;

/** Date -> 'HH:MM'. */
export const fmtTime = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

const fmtMinuteOfDay = (m) => `${pad(Math.floor((m % DAY_MIN) / 60))}:${pad(m % 60)}`;

/** Hours -> 'Mở cả ngày' | 'Chưa rõ giờ' | the intervals of `date`'s weekday joined with ' & '. */
export function fmtHours(hours, date = new Date()) {
  if (hours?.kind === 'always') return 'Mở cả ngày';
  if (hours?.kind !== 'weekly') return 'Chưa rõ giờ';
  const today = hours.days[date.getDay()] ?? [];
  if (!today.length) return 'Nghỉ hôm nay';
  return today.map(([open, close]) => `${fmtMinuteOfDay(open)}–${fmtMinuteOfDay(close)}`).join(' & ');
}

/** VND amount -> '120k' or '1,5tr'. */
export function fmtMoney(amount) {
  if (amount < 1e6) return `${Math.round(amount / 1000)}k`;
  return `${String(Math.round(amount / 1e5) / 10).replace('.', ',')}tr`;
}

const BADGES = {
  near_close: { icon: '🟠', text: 'Sắp đóng' },
  closes_during: { icon: '🔴', text: 'Đóng khi đang ở' },
  unknown_hours: { icon: '⚪', text: 'Chưa rõ giờ' },
  unverified: { icon: '⚪', text: 'Chưa chắc đúng quán' },
  no_coords: { icon: '⚪', text: 'Không có vị trí' },
};

/** Planner warning code -> {icon, text}. */
export const warningBadge = (code) => BADGES[code] ?? { icon: '⚪', text: code };

/** The sheet's map link when it is http(s); otherwise a Google Maps search for the address (spec 8). */
export function mapHref(place) {
  if (place.mapUrl && /^https?:\/\//i.test(place.mapUrl)) return place.mapUrl;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.address}, Hải Phòng`)}`;
}

/**
 * Free minutes before `stop` that are not travel: arriveAt - prev.leaveAt - travelMin.
 * (stop.waitMin only counts opening waits, so it is not used here.)
 */
export const idleMinutes = (prev, stop) =>
  Math.max(0, Math.round((stop.arriveAt - prev.leaveAt) / MIN_MS) - stop.travelMin);

/** Plan -> [{day (1-based), chain: 'A → B', count}] using each place's diversityLabel. */
export const dayChains = (plan, placesById) =>
  plan.days.map(({ index, stops }) => ({
    day: index + 1,
    chain: stops.map((s) => placesById.get(s.placeId)?.diversityLabel ?? '?').join(' → '),
    count: stops.length,
  }));
