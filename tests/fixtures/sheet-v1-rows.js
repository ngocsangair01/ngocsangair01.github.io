// Rows keyed by the exact sheet v1 header names. Ids are fake.
const H = {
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

export const HEADERS = Object.values(H);

const MAP_URL =
  'https://www.google.com/maps/place/x/@20.8607482,106.6823278,17z/data=!3d20.8607482!4d106.6823278';

/** Build a full row (all 11 headers) from a partial one. */
export function row(partial = {}) {
  const r = Object.fromEntries(HEADERS.map((h) => [h, '']));
  return Object.assign(r, partial);
}

export const ROWS = [
  row({ [H.category]: 'Bánh mì', [H.address]: '39A Đinh Tiên Hoàng', [H.mustTry]: 'bánh mì que', [H.hours]: '06:30–22:00', [H.map]: MAP_URL, [H.note]: '[Maps] Maps ghi số 39, không phải 39A', [H.id]: 'p-001', [H.kind]: 'Ăn sáng, Ăn vặt' }),
  row({ [H.category]: '', [H.address]: '152 trần phú', [H.mustTry]: 'bánh mì chảo', [H.hours]: '07:30–13:30 & 16:00–22:00', [H.map]: MAP_URL, [H.cost]: '120k', [H.id]: 'p-002', [H.stay]: '90' }),
  row({ [H.category]: 'Bánh đa', [H.address]: '46/48 Lạch Tray', [H.mustTry]: 'bánh đa cua', [H.hours]: '14:00–03:00', [H.map]: MAP_URL, [H.id]: 'p-003', [H.kind]: ' bữa  no ,ĂN ĐÊM' }),
  row({ [H.category]: 'Khác', [H.address]: '99 cầu đất', [H.mustTry]: 'mực đêm', [H.hours]: 'Google Maps không có giờ', [H.id]: 'p-004', [H.kind]: 'Ăn đêm' }),
  row({ [H.category]: '', [H.address]: '51 dư hàng', [H.mustTry]: 'bánh cuốn xương', [H.hours]: '18:00–02:00', [H.map]: MAP_URL, [H.id]: 'p-005' }),
  row({ [H.category]: '', [H.address]: '26A An Đà', [H.mustTry]: 'sứa đỏ', [H.map]: MAP_URL, [H.id]: 'p-006', [H.status]: 'closed_permanently' }),
];

// Fake edge-case rows.
export const NO_ID_ROW = row({ [H.category]: 'Bánh mì', [H.mustTry]: 'không id', [H.address]: 'x' });
export const EMPTY_ROW = row();
export const BLANK_FIRST_CATEGORY_ROW = row({ [H.mustTry]: 'mồ côi', [H.address]: 'y', [H.id]: 'e-001' });
export const H_KEYS = H;
