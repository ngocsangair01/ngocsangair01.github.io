const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Date -> ISO 8601 string in Asia/Ho_Chi_Minh, e.g. 2026-12-09T08:30:00+07:00. */
export function toIsoVn(date) {
  const t = date instanceof Date ? date.getTime() : NaN;
  if (Number.isNaN(t)) throw new TypeError('toIsoVn: valid Date required');
  return new Date(t + VN_OFFSET_MS).toISOString().slice(0, 19) + '+07:00';
}

/** Date -> ISO VN string; strings pass through unchanged. */
export function isoVnOrString(value) {
  return value instanceof Date ? toIsoVn(value) : value;
}
