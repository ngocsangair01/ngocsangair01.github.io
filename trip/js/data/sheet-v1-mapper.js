import { parseHours } from '../domain/opening-hours.js';
import { parseLatLng } from '../domain/geo.js';
import { DEFAULT_STAY_MIN } from '../domain/config.js';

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
};

const STATUSES = ['active', 'closed_permanently', 'unverified'];
const MIN_STAY = 30;
const MAX_STAY = 120;
const OTHER_CATEGORY = 'Khác';

const cell = (row, col) => String(row[col] ?? '').trim();

function parseStay(raw) {
  if (raw === '') return DEFAULT_STAY_MIN;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_STAY_MIN;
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

    places.push({
      id,
      category,
      name,
      address: cell(row, COL.address),
      mapUrl,
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      hours: parseHours(cell(row, COL.hours)),
      stayMinutes: parseStay(cell(row, COL.stay)),
      note: cell(row, COL.note),
      cost: cell(row, COL.cost) || null,
      status: parseStatus(cell(row, COL.status), id),
      diversityKey: isOther ? `${OTHER_CATEGORY}/${name}` : category,
      diversityLabel: isOther ? name : category,
    });
  });
  return places;
}
