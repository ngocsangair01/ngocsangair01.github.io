// Screen [1] (spec 8): trip start/end and optional daily rest windows. State persists in trip.setup.v1.
import { el } from './dom.js';
import { safeStorage, readJson, writeJson } from '../data/safe-storage.js';
import { MIN_TRIP_MIN } from '../domain/config.js';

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
    lunch: { on: false, start: '12:00', end: '14:00' },
    night: { on: false, start: '23:00', end: '07:00' },
    seed: 1,
  };
}

export function loadSetup(storage) {
  const saved = readJson(safeStorage(storage), SETUP_KEY);
  const base = defaultSetup();
  if (!saved || typeof saved !== 'object') return base;
  return { ...base, ...saved, lunch: { ...base.lunch, ...saved.lunch }, night: { ...base.night, ...saved.night } };
}

export const saveSetup = (storage, setup) => writeJson(safeStorage(storage), SETUP_KEY, setup);

/** Setup -> {startAt, endAt, rest} for generatePlans / trips.create. */
export function toPlanInput(setup) {
  const rest = {};
  for (const key of ['lunch', 'night']) {
    if (setup[key].on) rest[key] = { start: setup[key].start, end: setup[key].end };
  }
  return { startAt: parseLocalInput(setup.startAt), endAt: parseLocalInput(setup.endAt), rest };
}

/** Setup -> error message for the form, or null when it can be planned. */
export function validateSetup(setup) {
  const { startAt, endAt } = toPlanInput(setup);
  if (!startAt || !endAt) return 'Hãy chọn thời gian bắt đầu và kết thúc';
  if (endAt <= startAt) return 'Thời gian kết thúc phải sau thời gian bắt đầu';
  if (endAt - startAt < MIN_TRIP_MIN * 60000) return 'Khoảng thời gian quá ngắn';
  for (const key of ['lunch', 'night']) {
    if (setup[key].on && (!setup[key].start || !setup[key].end)) return 'Hãy chọn giờ nghỉ';
  }
  return null;
}

function restFieldset(key, label, value) {
  const times = el(
    'div',
    { class: 'times', hidden: !value.on },
    el('label', {}, 'Từ', el('input', { type: 'time', name: `${key}Start`, value: value.start, required: true })),
    el('label', {}, 'Đến', el('input', { type: 'time', name: `${key}End`, value: value.end, required: true })),
  );
  const toggle = el('input', { type: 'checkbox', name: `${key}On`, checked: value.on });
  toggle.addEventListener('change', () => {
    times.hidden = !toggle.checked;
    for (const input of times.querySelectorAll('input')) input.disabled = !toggle.checked;
  });
  for (const input of times.querySelectorAll('input')) input.disabled = !value.on;
  return el('fieldset', { class: 'rest' }, el('label', { class: 'check' }, toggle, label), times);
}

/** Render the setup form; onSubmit(setup) runs after validation and saving. */
export function renderSetup(root, { storage, onSubmit }) {
  const setup = loadSetup(storage);
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const form = el(
    'form',
    { class: 'card setup', novalidate: true },
    el('label', {}, 'Bắt đầu', el('input', { type: 'datetime-local', name: 'startAt', value: setup.startAt, required: true })),
    el('label', {}, 'Kết thúc', el('input', { type: 'datetime-local', name: 'endAt', value: setup.endAt, required: true })),
    restFieldset('lunch', 'Nghỉ trưa', setup.lunch),
    restFieldset('night', 'Nghỉ đêm', setup.night),
    error,
    el('button', { type: 'submit', class: 'primary' }, 'Gợi ý lịch trình'),
  );

  const read = () => {
    const f = form.elements;
    const rest = (key) => ({ on: f[`${key}On`].checked, start: f[`${key}Start`].value, end: f[`${key}End`].value });
    return { ...setup, startAt: f.startAt.value, endAt: f.endAt.value, lunch: rest('lunch'), night: rest('night') };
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

  root.append(el('h2', {}, 'Thiết lập chuyến đi'), form);
}
