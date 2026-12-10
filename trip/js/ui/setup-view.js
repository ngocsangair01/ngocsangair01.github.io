// Screen [1] (spec 8, v2 2026-12-10): arrival/leave times and the hotel (check-in, checkout, wake-up).
// State persists in trip.setup.v1 (older saved lunch/night fields are ignored).
import { el } from './dom.js';
import { safeStorage, readJson, writeJson } from '../data/safe-storage.js';
import { MIN_TRIP_MIN, DEFAULT_HOTEL } from '../domain/config.js';

export const SETUP_KEY = 'trip.setup.v1';

const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const HALF_HOUR_MS = 30 * 60000;
const DEFAULT_LENGTH_MS = 12 * 3600000;

/** 'YYYY-MM-DDTHH:MM' (datetime-local) -> local Date, or null. */
export function parseLocalInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

function defaultSetup(now = new Date()) {
  const start = new Date(Math.ceil(now.getTime() / HALF_HOUR_MS) * HALF_HOUR_MS);
  return {
    startAt: toLocalInput(start),
    endAt: toLocalInput(new Date(start.getTime() + DEFAULT_LENGTH_MS)),
    hotel: { ...DEFAULT_HOTEL },
    seed: 1,
  };
}

export function loadSetup(storage) {
  const saved = readJson(safeStorage(storage), SETUP_KEY);
  const base = defaultSetup();
  if (!saved || typeof saved !== 'object') return base;
  const { lunch, night, ...rest } = saved; // v1 rest windows are replaced by the hotel settings
  const hotel = saved.hotel && typeof saved.hotel === 'object' ? saved.hotel : {};
  return { ...base, ...rest, hotel: { ...base.hotel, ...hotel } };
}

export const saveSetup = (storage, setup) => writeJson(safeStorage(storage), SETUP_KEY, setup);

/** Setup -> {startAt, endAt, rest} for generatePlans / trips.create; rest is the v2 hotel value. */
export function toPlanInput(setup) {
  const { checkIn, checkOut, wake } = setup.hotel ?? DEFAULT_HOTEL;
  return { startAt: parseLocalInput(setup.startAt), endAt: parseLocalInput(setup.endAt), rest: { v: 2, checkIn, checkOut, wake } };
}

const HHMM_RE = /^\d{2}:\d{2}$/;

/** Setup -> error message for the form, or null when it can be planned. */
export function validateSetup(setup) {
  const { startAt, endAt, rest } = toPlanInput(setup);
  if (!startAt || !endAt) return 'Hãy chọn thời gian bắt đầu và kết thúc';
  if (endAt <= startAt) return 'Thời gian kết thúc phải sau thời gian bắt đầu';
  if (endAt - startAt < MIN_TRIP_MIN * 60000) return 'Khoảng thời gian quá ngắn';
  if (![rest.checkIn, rest.checkOut, rest.wake].every((t) => HHMM_RE.test(t ?? ''))) return 'Hãy chọn giờ nhận/trả phòng và giờ thức dậy';
  return null;
}

const timeField = (label, name, value) => el('label', {}, label, el('input', { type: 'time', name, value, required: true }));

// The hotel block: collapsible, open by default.
const hotelFieldset = (hotel) =>
  el(
    'details',
    { class: 'hotel', open: true },
    el('summary', {}, el('span', { 'aria-hidden': 'true' }, '🏨'), 'Khách sạn'),
    el(
      'div',
      { class: 'times' },
      timeField('Nhận phòng', 'checkIn', hotel.checkIn),
      timeField('Trả phòng', 'checkOut', hotel.checkOut),
      timeField('Thức dậy', 'wake', hotel.wake),
    ),
  );

/** Render the setup form; onSubmit(setup) runs after validation and saving. */
export function renderSetup(root, { storage, onSubmit }) {
  const setup = loadSetup(storage);
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const form = el(
    'form',
    { class: 'card setup', novalidate: true },
    el('label', {}, 'Giờ đến', el('input', { type: 'datetime-local', name: 'startAt', value: setup.startAt, required: true })),
    el('label', {}, 'Giờ về', el('input', { type: 'datetime-local', name: 'endAt', value: setup.endAt, required: true })),
    hotelFieldset(setup.hotel),
    error,
    el('button', { type: 'submit', class: 'primary' }, 'Gợi ý lịch trình'),
  );

  const read = () => {
    const f = form.elements;
    const hotel = { checkIn: f.checkIn.value, checkOut: f.checkOut.value, wake: f.wake.value };
    return { ...setup, startAt: f.startAt.value, endAt: f.endAt.value, hotel };
  };
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };

  form.addEventListener('input', () => {
    error.hidden = true;
    saveSetup(storage, read());
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const next = read();
    const problem = validateSetup(next);
    if (problem) return fail(problem);
    next.seed = (Date.now() ^ Math.floor(Math.random() * 2 ** 31)) >>> 0; // new plans on every submit
    saveSetup(storage, next);
    onSubmit(next);
  });

  root.append(
    el('h2', {}, 'Thiết lập chuyến đi'),
    el('p', { class: 'lead' }, 'Chọn giờ đến, giờ về và giờ khách sạn — app gợi ý quán theo nhịp ăn trong ngày.'),
    form,
  );
}
