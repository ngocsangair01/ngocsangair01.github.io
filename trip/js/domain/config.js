export const NEAR_CLOSE_MIN = 30;
export const TRAVEL_BUFFER_MIN = 10;
export const SPEED_KMH = 20;
export const ROAD_FACTOR = 1.3;
export const DEFAULT_STAY_MIN = 60;
export const NO_COORDS_TRAVEL_MIN = 20;
export const DAY_BOUNDARY = "05:00";
export const MAX_PLANS = 5;
export const CANDIDATES = 20;
// Ruling R20: places with unknown hours are only planned for arrivals in [07:00, 22:00] local.
export const UNKNOWN_HOURS_FROM_MIN = 7 * 60;
export const UNKNOWN_HOURS_TO_MIN = 22 * 60;
// Shortest trip range the setup screen accepts (minimum stay).
export const MIN_TRIP_MIN = 30;

// ---- Trip planner v2: day rhythm (spec 2026-12-10). Values are Claude's defaults; the user may tune them. ----
// Place kinds (sheet column `Kiểu`), internal codes.
export const KINDS = ['breakfast', 'meal', 'snack', 'drink', 'fun', 'late'];
// Kinds that make a stop a "bữa no" when the stop is matched through them.
export const FILLING_KINDS = ['breakfast', 'meal', 'late'];
// Default stay (minutes) by primary kind when `Ở lại (phút)` is empty.
export const DEFAULT_STAY_BY_KIND = { breakfast: 45, meal: 60, snack: 30, drink: 90, fun: 120, late: 45 };
// Minimum minutes from leaving one "bữa no" to arriving at the next.
export const MEAL_GAP_MIN = 120;
// Rest schedule (spec update "Lịch nghỉ"): defaults of the per-night rows, checkout on the leaving day, and the
// start of a trip day when the previous night's break is off (or there is none).
export const DEFAULT_BREAKS = { lunch: { start: '14:00', end: '17:00' }, night: { start: '23:00', end: '08:00' } };
export const DEFAULT_CHECKOUT = '12:00';
export const DEFAULT_WAKE = '08:00';
// A slot whose arrival window is cut shorter than this (by arrival/leave/rest) is dropped.
export const SLOT_MIN_WINDOW_MIN = 45;
// Day slots in order. from/to: arrival window ('24:30' = 00:30 next day). kinds: preference left to right.
// main: counts toward the plan's primary ranking. repeat: stops allowed in the slot.
// needs: the slot is only used when that slot was filled earlier the same day.
// afterCheckout: on the leaving day, arrival is not before checkout (trả phòng → ăn trưa); when it is filled,
// nothing more is planned that day (lên tàu). skipLateArrival: not used on the arrival day when arriving at or
// after ARRIVAL_MEAL_FROM. opensAtLateArrival: on that day the window opens at the arrival time.
export const SLOTS = [
  { code: 'breakfast', label: 'Ăn sáng', from: '07:00', to: '10:00', kinds: ['breakfast', 'meal'], main: true, repeat: 1, skipLateArrival: true },
  { code: 'morning_drink', label: 'Cà phê sáng', from: '07:00', to: '11:30', kinds: ['drink'], main: false, repeat: 1, needs: 'breakfast', skipLateArrival: true },
  { code: 'lunch', label: 'Bữa trưa', from: '10:30', to: '13:30', kinds: ['meal'], main: true, repeat: 1, afterCheckout: true, opensAtLateArrival: true },
  { code: 'afternoon', label: 'Ăn vặt / uống chiều', from: '12:00', to: '15:30', kinds: ['snack', 'drink'], main: false, repeat: 2 },
  { code: 'dinner', label: 'Bữa tối', from: '17:00', to: '20:00', kinds: ['meal'], main: true, repeat: 1 },
  { code: 'fun', label: 'Đi chơi', from: '19:00', to: '22:00', kinds: ['fun', 'drink', 'snack'], main: false, repeat: 1 },
  { code: 'late', label: 'Ăn đêm', from: '21:00', to: '24:30', kinds: ['late', 'snack'], main: true, repeat: 1 },
];
// Candidate score: KIND_RANK_STEP per step down the slot's kind list; FILL_BONUS is subtracted for every
// filled slot, and a candidate costing more than FILL_BONUS (travel + warnings + kind rank) is not used.
export const KIND_RANK_STEP = 15;
export const FILL_BONUS = 90;
// Beam-ranking cost of passing over a main slot (non-main slots cost FILL_BONUS, the bonus they lose).
export const MAIN_SKIP_COST = 300;
// Leaving day: every stop ends at least this long before Giờ về.
export const DEPART_BUFFER_MIN = 30;
// Arriving at or after this time: the arrival day starts with a meal (no Ăn sáng / Cà phê sáng).
export const ARRIVAL_MEAL_FROM = '08:30';
