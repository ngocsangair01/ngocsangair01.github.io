// Hand-built Place[] for planner tests. Ids and coordinates are fake (around Hải Phòng).
import { parseHours } from '../../trip/js/domain/opening-hours.js';
import { inferKinds } from '../../trip/js/domain/kinds.js';

function place({ id, category, name, hours, lat = null, lng = null, stay = 60, status = 'active', kinds = inferKinds(category) }) {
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
    kinds,
  };
}

// Categories match the real sheet: Bánh mì, Bún, Nước, Bánh đa, Nem, Bánh bèo, Khác.
export const PLACES = [
  place({ id: 'f-01', category: 'Bánh mì', name: 'bánh mì que', hours: '06:30–22:00', lat: 20.8607, lng: 106.6823, stay: 30 }),
  place({ id: 'f-02', category: 'Bánh mì', name: 'bánh mì chảo', hours: '07:30–13:30 & 16:00–22:00', lat: 20.8571, lng: 106.6861, stay: 90 }),
  // Overnight places (close after midnight).
  place({ id: 'f-03', category: 'Bánh đa', name: 'bánh đa cua', hours: '14:00–03:00', lat: 20.8655, lng: 106.6790 }),
  place({ id: 'f-04', category: 'Bánh đa', name: 'bánh đa ngan', hours: '06:00–12:00', lat: 20.8512, lng: 106.6905 }),
  place({ id: 'f-05', category: 'Khác', name: 'bánh cuốn xương', hours: '18:00–02:00', lat: 20.8580, lng: 106.6750, stay: 45 }),
  // Unknown hours, no coordinates.
  place({ id: 'f-06', category: 'Khác', name: 'mực đêm', hours: 'Google Maps không có giờ' }),
  // Always open.
  place({ id: 'f-07', category: 'Nước', name: 'cà phê trứng', hours: 'Mở cả ngày', lat: 20.8620, lng: 106.6880, stay: 90 }),
  // Unverified.
  place({ id: 'f-08', category: 'Nước', name: 'chè Hải Phòng', hours: '09:00–22:30', lat: 20.8640, lng: 106.6920, stay: 45, status: 'unverified' }),
  place({ id: 'f-09', category: 'Nem', name: 'nem cua bể', hours: '10:00–14:00 & 17:00–21:30', lat: 20.8490, lng: 106.6850 }),
  place({ id: 'f-10', category: 'Bún', name: 'bún cá', hours: '06:00–11:00', lat: 20.8550, lng: 106.6950, stay: 45 }),
  place({ id: 'f-11', category: 'Bún', name: 'bún tôm', hours: '15:00–00:30', lat: 20.8530, lng: 106.6800 }),
  place({ id: 'f-12', category: 'Bánh bèo', name: 'bánh bèo nóng', hours: 'T2-T6: 06:00–10:00; T7-CN: 06:00–11:00', lat: 20.8600, lng: 106.6700, stay: 45 }),
  // Closed permanently but "open" all day, so only the status keeps it out.
  place({ id: 'f-13', category: 'Bánh bèo', name: 'bánh bèo cũ', hours: 'Mở cả ngày', lat: 20.8610, lng: 106.6830, status: 'closed_permanently' }),
];

export const byId = (id) => PLACES.find((p) => p.id === id);
export { place };
