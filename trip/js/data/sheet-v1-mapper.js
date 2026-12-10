import { parseHours } from '../domain/opening-hours.js';
import { parseLatLng } from '../domain/geo.js';
import { DEFAULT_STAY_MIN, DEFAULT_STAY_BY_KIND } from '../domain/config.js';
import { parseKinds, inferKinds } from '../domain/kinds.js';

// The only place that knows the sheet's column layout.
const COL = {
  category: 'Danh mục',
  address: 'Địa chỉ',
  mustTry: 'Must try',
  hours: 'Thời gian (mở đóng cửa hàng ngày)',
  map: 'Map',
  note: 'Note',
  cost: 'Thiệt hại (2 người)',
  id: 'id',
  stay: 'Ở lại (phút)',
  status: 'Trạng thái',
  kind: 'Kiểu',
};

const STATUSES = ['active', 'closed_permanently', 'unverified'];
const MIN_STAY = 30;
const MAX_STAY = 120;
const OTHER_CATEGORY = 'Khác';

const cell = (row, col) => String(row[col] ?? '').trim();

// Invalid `Kiểu` parts already reported (one console.warn per value).
const warnedKinds = new Set();

function parseKindCell(raw, category) {
  const { kinds, invalid } = parseKinds(raw);
  for (const part of invalid) {
    if (warnedKinds.has(part)) continue;
    warnedKinds.add(part);
    console.warn(`sheet-v1-mapper: unknown Kiểu "${part}", ignored`);
  }
  return kinds.length ? kinds : inferKinds(category);
}

function parseStay(raw, kinds) {
  const fallback = DEFAULT_STAY_BY_KIND[kinds[0]] ?? DEFAULT_STAY_MIN;
  if (raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_STAY, Math.max(MIN_STAY, Math.round(n)));
}

function parseStatus(raw, ref) {
  const s = raw.toLowerCase();
  if (s === '') return 'active';
  if (STATUSES.includes(s)) return s;
  console.warn(`sheet-v1-mapper: unknown status "${raw}" for ${ref}, using "active"`);
  return 'active';
}

/** Map raw sheet rows (keyed by header) to Place[]. */
export function mapPlaces(rows) {
  const places = [];
  let lastCategory = '';
  rows.forEach((row, index) => {
    if (Object.values(row).every((v) => String(v ?? '').trim() === '')) return;

    const category = cell(row, COL.category) || lastCategory;
    lastCategory = category;

    const id = cell(row, COL.id);
    if (!id) {
      console.warn(`sheet-v1-mapper: row ${index} has no id, dropped`);
      return;
    }

    const name = cell(row, COL.mustTry);
    const mapUrl = cell(row, COL.map) || null;
    const coords = parseLatLng(mapUrl);
    const isOther = category === OTHER_CATEGORY;
    const kinds = parseKindCell(cell(row, COL.kind), category);

    places.push({
      id,
      category,
      name,
      address: cell(row, COL.address),
      mapUrl,
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      hours: parseHours(cell(row, COL.hours)),
      stayMinutes: parseStay(cell(row, COL.stay), kinds),
      note: cell(row, COL.note),
      cost: cell(row, COL.cost) || null,
      status: parseStatus(cell(row, COL.status), id),
      diversityKey: isOther ? `${OTHER_CATEGORY}/${name}` : category,
      diversityLabel: isOther ? name : category,
      kinds,
    });
  });
  return places;
}
