// Hand-built Place[] for planner tests. Ids and coordinates are fake (around Hải Phòng).
import { parseHours } from '../../trip/js/domain/opening-hours.js';

function place({ id, category, name, hours, lat = null, lng = null, stay = 60, status = 'active' }) {
  const isOther = category === 'Khác';
  return {
    id,
    category,
    name,
    address: `${id} address`,
    mapUrl: null,
    lat,
    lng,
    hours: parseHours(hours),
    stayMinutes: stay,
    note: '',
    cost: null,
    status,
    diversityKey: isOther ? `Khác/${name}` : category,
    diversityLabel: isOther ? name : category,
  };
}

export const PLACES = [
  place({ id: 'f-01', category: 'Bánh mì', name: 'bánh mì que', hours: '06:30–22:00', lat: 20.8607, lng: 106.6823, stay: 30 }),
  place({ id: 'f-02', category: 'Bánh mì', name: 'bánh mì chảo', hours: '07:30–13:30 & 16:00–22:00', lat: 20.8571, lng: 106.6861, stay: 90 }),
  place({ id: 'f-03', category: 'Bánh đa cua', name: 'bánh đa cua', hours: '07:00–21:00', lat: 20.8512, lng: 106.6905 }),
  // Overnight places (close after midnight).
  place({ id: 'f-04', category: 'Bánh đa rán', name: 'bánh đa rán', hours: '17:00–03:00', lat: 20.8655, lng: 106.6790 }),
  place({ id: 'f-05', category: 'Khác', name: 'bánh cuốn xương', hours: '18:00–02:00', lat: 20.8580, lng: 106.6750, stay: 45 }),
  place({ id: 'f-06', category: 'Ốc', name: 'ốc đêm', hours: '15:00–00:30', lat: 20.8530, lng: 106.6800, stay: 90 }),
  // Unknown hours, no coordinates.
  place({ id: 'f-07', category: 'Khác', name: 'mực đêm', hours: 'Google Maps không có giờ' }),
  // Always open.
  place({ id: 'f-08', category: 'Cà phê', name: 'cà phê trứng', hours: 'Mở cả ngày', lat: 20.8620, lng: 106.6880, stay: 90 }),
  place({ id: 'f-09', category: 'Nem cua bể', name: 'nem cua bể', hours: '10:00–14:00 & 17:00–21:30', lat: 20.8490, lng: 106.6850 }),
  // Unverified.
  place({ id: 'f-10', category: 'Chè', name: 'chè Hải Phòng', hours: '09:00–22:30', lat: 20.8640, lng: 106.6920, stay: 45, status: 'unverified' }),
  place({ id: 'f-11', category: 'Sứa', name: 'sứa đỏ', hours: '06:00–11:00', lat: 20.8550, lng: 106.6950, stay: 45 }),
  place({ id: 'f-12', category: 'Bánh cuốn', name: 'bánh cuốn nóng', hours: 'T2-T6: 06:00–10:00; T7-CN: 06:00–11:00', lat: 20.8600, lng: 106.6700, stay: 45 }),
  // Closed permanently but "open" all day, so only the status keeps it out.
  place({ id: 'f-13', category: 'Lẩu', name: 'lẩu cua', hours: 'Mở cả ngày', lat: 20.8610, lng: 106.6830, status: 'closed_permanently' }),
];

export const byId = (id) => PLACES.find((p) => p.id === id);
export { place };
