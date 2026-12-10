// Screen [1] (spec 8, v2 + "Lịch nghỉ"): arrival/leave times and the per-night rest schedule (nghỉ trưa / nghỉ
// đêm rows with a checkbox and two times each, then Trả phòng). State persists in trip.setup.v1 as
// {startAt, endAt, checkOut, breakEdits: {'lunch:YYYY-MM-DD': {on, start, end}, …}, seed}; rows are regenerated
// from the dates and user-edited rows are kept by key. Older saved hotel / lunch / night fields are migrated.
// Quán muốn đến: `mustVisit: placeId[]` in the same setup, picked in the ⭐ block (ui/must-visit.js).
import { el } from './dom.js';
import { fmtDayDate } from './format.js';
import { safeStorage, readJson, writeJson } from '../data/safe-storage.js';
import { MIN_TRIP_MIN, DEFAULT_BREAKS, DEFAULT_CHECKOUT } from '../domain/config.js';
import { defaultBreaks, applyEdits, breakKey, nightsBetween, scheduleOf } from '../domain/rest-schedule.js';
import { mustVisitBlock } from './must-visit.js';

export const SETUP_KEY = 'trip.setup.v1';

const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const HALF_HOUR_MS = 30 * 60000;
const DEFAULT_LENGTH_MS = 12 * 3600000;
const HHMM_RE = /^\d{2}:\d{2}$/;
const KEY_RE = /^(lunch|night):\d{4}-\d{2}-\d{2}$/;
const BREAK_LABELS = { lunch: 'Nghỉ trưa', night: 'Nghỉ đêm' };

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
    checkOut: DEFAULT_CHECKOUT,
    breakEdits: {},
    mustVisit: [],
    seed: 1,
  };
}

const editsOf = (rows) => Object.fromEntries(rows.map((r) => [breakKey(r.kind, r.date), { on: r.on, start: r.start, end: r.end }]));
const isTime = (v) => typeof v === 'string' && HHMM_RE.test(v);

// Older saved setups: v2 hotel {checkIn, checkOut, wake} or v1 {lunch, night: {on, start, end}} -> row edits
// for the saved dates (same mapping as stored trips, domain/rest-schedule.js).
function migratedEdits(saved) {
  const startAt = parseLocalInput(saved.startAt);
  const endAt = parseLocalInput(saved.endAt);
  if (!startAt || !endAt) return {};
  const h = saved.hotel;
  if (h && typeof h === 'object') {
    const lunch = { start: isTime(h.checkIn) ? h.checkIn : DEFAULT_BREAKS.lunch.start, end: DEFAULT_BREAKS.lunch.end };
    const night = { start: DEFAULT_BREAKS.night.start, end: isTime(h.wake) ? h.wake : DEFAULT_BREAKS.night.end };
    return editsOf(defaultBreaks(startAt, endAt, { lunch, night }));
  }
  const w = (v, fallback) => (v && typeof v === 'object' && isTime(v.start) && isTime(v.end) ? { start: v.start, end: v.end } : fallback);
  if (saved.lunch || saved.night) {
    return editsOf(defaultBreaks(startAt, endAt, {
      lunch: w(saved.lunch, DEFAULT_BREAKS.lunch),
      night: w(saved.night, DEFAULT_BREAKS.night),
      lunchOn: Boolean(saved.lunch?.on),
      nightOn: Boolean(saved.night?.on),
    }));
  }
  return {};
}

export function loadSetup(storage) {
  const saved = readJson(safeStorage(storage), SETUP_KEY);
  const base = defaultSetup();
  if (!saved || typeof saved !== 'object') return base;
  const { hotel, lunch, night, breakEdits, checkOut, mustVisit, ...rest } = saved;
  const must = [...new Set(Array.isArray(mustVisit) ? mustVisit.filter((id) => typeof id === 'string') : [])];
  const edits = {};
  for (const [key, value] of Object.entries(breakEdits && typeof breakEdits === 'object' ? breakEdits : migratedEdits(saved))) {
    if (KEY_RE.test(key) && value && typeof value === 'object') edits[key] = { on: Boolean(value.on), start: String(value.start ?? ''), end: String(value.end ?? '') };
  }
  const out = isTime(checkOut) ? checkOut : isTime(hotel?.checkOut) ? hotel.checkOut : DEFAULT_CHECKOUT;
  return { ...base, ...rest, checkOut: out, breakEdits: edits, mustVisit: must };
}

export const saveSetup = (storage, setup) => writeJson(safeStorage(storage), SETUP_KEY, setup);

/** The rest-schedule rows for the setup's dates, with the user's edits applied by key. */
export function breakRows(setup) {
  const startAt = parseLocalInput(setup.startAt);
  const endAt = parseLocalInput(setup.endAt);
  if (!startAt || !endAt) return [];
  return applyEdits(defaultBreaks(startAt, endAt), setup.breakEdits);
}

/**
 * A saved trip ({startAt, endAt, restWindows}) as a setup form (editing an itinerary): dates as
 * datetime-local, the rest schedule as row edits (any stored version), checkout and must-visit ids.
 */
export function setupFromTrip(trip) {
  const startAt = new Date(trip.startAt);
  const endAt = new Date(trip.endAt);
  const rest = trip.restWindows && typeof trip.restWindows === 'object' ? trip.restWindows : {};
  const schedule = scheduleOf(rest, startAt, endAt);
  const mustVisit = Array.isArray(rest.mustVisit) ? rest.mustVisit.filter((id) => typeof id === 'string') : [];
  return {
    startAt: toLocalInput(startAt),
    endAt: toLocalInput(endAt),
    checkOut: schedule.checkOut ?? DEFAULT_CHECKOUT,
    breakEdits: editsOf(schedule.breaks),
    mustVisit,
    seed: 1,
  };
}

/** Setup with one row's values stored as a user edit. */
export const withRowEdit = (setup, row) => ({
  ...setup,
  breakEdits: { ...setup.breakEdits, [breakKey(row.kind, row.date)]: { on: Boolean(row.on), start: row.start, end: row.end } },
});

/**
 * Setup -> {startAt, endAt, rest} for generatePlans / trips.create; rest is the v3 rest schedule, with the
 * trip's must-visit place ids in rest.mustVisit when there are any (kept with the trip for re-plans).
 */
export function toPlanInput(setup) {
  const mustVisit = Array.isArray(setup.mustVisit) ? setup.mustVisit : [];
  return {
    startAt: parseLocalInput(setup.startAt),
    endAt: parseLocalInput(setup.endAt),
    rest: { v: 3, checkOut: setup.checkOut ?? DEFAULT_CHECKOUT, breaks: breakRows(setup), ...(mustVisit.length ? { mustVisit } : {}) },
  };
}

/** Setup -> error message for the form, or null when it can be planned. */
export function validateSetup(setup) {
  const { startAt, endAt, rest } = toPlanInput(setup);
  if (!startAt || !endAt) return 'Hãy chọn thời gian bắt đầu và kết thúc';
  if (endAt <= startAt) return 'Thời gian kết thúc phải sau thời gian bắt đầu';
  if (endAt - startAt < MIN_TRIP_MIN * 60000) return 'Khoảng thời gian quá ngắn';
  if (rest.breaks.some((b) => b.on && !(isTime(b.start) && isTime(b.end)))) return 'Hãy chọn giờ nghỉ';
  if (rest.breaks.some((b) => b.on && b.kind === 'lunch' && b.end <= b.start)) return 'Giờ kết thúc nghỉ trưa phải sau giờ bắt đầu';
  if (nightsBetween(startAt, endAt) > 0 && !isTime(rest.checkOut)) return 'Hãy chọn giờ trả phòng';
  return null;
}

const dateOf = (key) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));

function breakRow(row) {
  const toggle = el('input', { type: 'checkbox', 'data-field': 'on', checked: row.on });
  const time = (field, label, value) =>
    el('label', {}, label, el('input', { type: 'time', 'data-field': field, value, disabled: !row.on, 'aria-label': `${BREAK_LABELS[row.kind]} ${row.date} ${label}` }));
  return el(
    'div',
    { class: `break-row${row.on ? '' : ' off'}`, 'data-kind': row.kind, 'data-date': row.date },
    el('label', { class: 'check' }, toggle, el('span', { class: 'break-name' }, BREAK_LABELS[row.kind]), el('span', { class: 'break-date' }, fmtDayDate(dateOf(row.date)))),
    el('div', { class: 'times' }, time('start', 'Từ', row.start), time('end', 'Đến', row.end)),
  );
}

const checkoutRow = (setup) =>
  el(
    'div',
    { class: 'break-row checkout' },
    el('p', { class: 'break-title' }, el('span', { class: 'break-name' }, 'Trả phòng'), el('span', { class: 'break-date' }, fmtDayDate(parseLocalInput(setup.endAt)))),
    el('div', { class: 'times' }, el('label', {}, 'Giờ', el('input', { type: 'time', name: 'checkOut', value: setup.checkOut, required: true, 'aria-label': 'Giờ trả phòng' }))),
  );

/**
 * The setup form (Giờ đến / Giờ về, Lịch nghỉ, ⭐ Quán muốn đến) over an in-memory setup. onChange(setup) runs
 * after every edit; onSubmit(setup) after validation (submitLabel names the button). Reused by the itinerary
 * editor ("Gợi ý lại"). Returns the form element.
 */
export function setupForm({ initial, onChange = () => {}, onSubmit, submitLabel = 'Gợi ý lịch trình', loadPlaces = null, liveErrors = false }) {
  let setup = initial;
  const changed = (next) => {
    setup = next;
    onChange(setup);
  };
  const error = el('p', { class: 'error', role: 'alert', hidden: true });
  const list = el('div', { class: 'break-list' });
  const schedule = el('details', { class: 'rest-schedule', open: true }, el('summary', {}, el('span', { 'aria-hidden': 'true' }, '🛏'), 'Lịch nghỉ'), list);

  // Rows follow the dates; hidden for a same-day trip (no nights, no breaks).
  const drawRows = () => {
    const rows = breakRows(setup);
    const startAt = parseLocalInput(setup.startAt);
    const endAt = parseLocalInput(setup.endAt);
    schedule.hidden = !(startAt && endAt && nightsBetween(startAt, endAt) > 0);
    list.replaceChildren(...rows.map(breakRow), ...(schedule.hidden ? [] : [checkoutRow(setup)]));
  };

  const form = el(
    'form',
    { class: 'card setup', novalidate: true },
    el('label', {}, 'Giờ đến', el('input', { type: 'datetime-local', name: 'startAt', value: setup.startAt, required: true })),
    el('label', {}, 'Giờ về', el('input', { type: 'datetime-local', name: 'endAt', value: setup.endAt, required: true })),
    schedule,
    ...(loadPlaces
      ? mustVisitBlock({
        loadPlaces,
        getIds: () => setup.mustVisit,
        onChange: (ids) => changed({ ...setup, mustVisit: ids }),
        hoursAt: () => parseLocalInput(setup.startAt) ?? new Date(),
      })
      : []),
    error,
    el('button', { type: 'submit', class: 'primary' }, submitLabel),
  );
  drawRows();

  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
  };

  const onEdit = (event) => {
    const target = event.target;
    error.hidden = true;
    const rowEl = target.closest('.break-row[data-kind]');
    if (rowEl) {
      const field = (name) => rowEl.querySelector(`[data-field="${name}"]`);
      const row = { kind: rowEl.dataset.kind, date: rowEl.dataset.date, on: field('on').checked, start: field('start').value, end: field('end').value };
      rowEl.classList.toggle('off', !row.on);
      for (const input of rowEl.querySelectorAll('input[type="time"]')) input.disabled = !row.on;
      changed(withRowEdit(setup, row));
    } else if (target.name === 'checkOut') {
      changed({ ...setup, checkOut: target.value });
    } else if (target.name === 'startAt' || target.name === 'endAt') {
      changed({ ...setup, [target.name]: target.value });
      drawRows();
    }
    // liveErrors (itinerary editor): the setup problem shows while editing, not only on submit.
    const problem = liveErrors ? validateSetup(setup) : null;
    if (problem) fail(problem);
  };
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const problem = validateSetup(setup);
    if (problem) return fail(problem);
    changed({ ...setup, seed: (Date.now() ^ Math.floor(Math.random() * 2 ** 31)) >>> 0 }); // new plans on every submit
    onSubmit(setup);
  });
  return form;
}

/** Render the setup screen (saved in trip.setup.v1); onSubmit(setup) runs after validation and saving. */
export function renderSetup(root, { storage, onSubmit, loadPlaces = null }) {
  const form = setupForm({ initial: loadSetup(storage), onChange: (setup) => saveSetup(storage, setup), onSubmit, loadPlaces });
  root.append(
    el('div', { class: 'title-row' },
      el('h2', {}, 'Thiết lập chuyến đi'),
      el('a', { class: 'title-link', href: '#/itineraries' }, el('span', { 'aria-hidden': 'true' }, '🗂️'), 'Lịch trình đã lưu')),
    el('p', { class: 'lead' }, 'Chọn giờ đến, giờ về và lịch nghỉ — app gợi ý quán theo nhịp ăn trong ngày.'),
    form,
  );
}
