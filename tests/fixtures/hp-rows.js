// Realistic Hải Phòng sheet rows for the v2 day-rhythm planner (invented, fake ids, approximate coordinates).
// Together with ROWS they are the demo data set (?demo=1). Some `Kiểu` cells are empty on purpose
// (inferred from `Danh mục`), one is oddly spaced/cased and one has an invalid part.
import { row, ROWS, H_KEYS as H } from './sheet-v1-rows.js';

const mapAt = (lat, lng) => `https://www.google.com/maps/place/x/@${lat},${lng},17z/data=!3d${lat}!4d${lng}`;

const r = (id, category, name, hours, kind, [lat, lng] = [], extra = {}) =>
  row({
    [H.id]: id,
    [H.category]: category,
    [H.mustTry]: name,
    [H.address]: `${id} phố demo`,
    [H.hours]: hours,
    [H.kind]: kind,
    [H.map]: lat ? mapAt(lat, lng) : '',
    ...extra,
  });

export const HP_ROWS = [
  r('hp-01', 'Bánh mì', 'bánh mì pate cột đèn', '07:00–23:00', '', [20.8592, 106.6841]),
  r('hp-02', 'Bún', 'bún cá cay', '06:00–11:00', 'Ăn sáng, Bữa no', [20.8551, 106.6948]),
  r('hp-03', 'Bún', 'bún tôm', '15:00–00:30', 'Bữa no, Ăn đêm', [20.8533, 106.6802]),
  r('hp-04', 'Bún', 'bún chả', '10:00–14:00', '', [20.8575, 106.6880]),
  r('hp-05', 'Bánh đa', 'bánh đa cua bể', '06:00–22:00', 'Bữa no', [20.8618, 106.6812]),
  r('hp-06', 'Nem', 'nem cua bể', '10:00–14:00 & 17:00–21:30', 'Bữa no', [20.8491, 106.6851]),
  r('hp-07', 'Nước', 'cà phê trứng', 'Mở cả ngày', 'Đồ uống', [20.8621, 106.6879]),
  r('hp-08', 'Nước', 'chè Hải Phòng', '09:00–22:30', 'Đồ uống, Ăn vặt', [20.8640, 106.6920], { [H.stay]: '45' }),
  r('hp-09', 'Nước', 'trà chanh', '08:00–23:00', '', [20.8603, 106.6866]),
  r('hp-10', 'Nước', 'cà phê vợt', '06:00–18:00', 'Đồ uống', [20.8566, 106.6829]),
  r('hp-11', 'Bánh bèo', 'bánh bèo nóng', 'T2-T6: 06:00–10:00; T7-CN: 06:00–11:00', '', [20.8600, 106.6700]),
  r('hp-12', 'Bánh bèo', 'bánh bèo chiều', '13:00–19:00', 'Ăn vặt', [20.8587, 106.6795]),
  r('hp-13', 'Khác', 'chợ đêm Tam Bạc', '18:00–23:00', 'Vui chơi', [20.8622, 106.6772]),
  r('hp-14', 'Khác', 'phố đi bộ', 'Mở cả ngày', 'Vui chơi, Đồ uống', [20.8583, 106.6856]),
  r('hp-15', 'Khác', 'nhà hát lớn', '08:00–22:00', 'Vui chơi', [20.8579, 106.6830]),
  r('hp-16', 'Khác', 'bánh khúc', '08:00–20:00', 'Ăn vặt, ăn tráng miệng', [20.8545, 106.6873]),
  r('hp-17', 'Khác', 'ốc', '15:00–23:30', 'ăn vặt,ăn đêm', [20.8512, 106.6833]),
  r('hp-18', 'Khác', 'cháo sườn', '05:30–10:00 & 16:00–23:00', 'Ăn sáng, Ăn đêm', [20.8608, 106.6890]),
  r('hp-19', 'Bánh đa', 'bánh đa trộn', '09:00–21:00', '', [20.8531, 106.6908]),
  r('hp-20', 'Nem', 'nem rán', '16:00–22:00', 'Bữa no, Ăn vặt', [20.8560, 106.6760]),
];

/** Demo data set: the edge-case rows plus the realistic ones. */
export const DEMO_ROWS = [...ROWS, ...HP_ROWS];
