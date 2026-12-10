// In-memory stand-ins for the Google services the trip API uses (SpreadsheetApp, LockService, Utilities, …),
// so backend handlers run end-to-end in node:vm. Only the calls the backend makes are implemented.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const DIR = new URL('../../backend/trip-api/', import.meta.url);
const FILES = ['logic.js', 'sheet.js', 'places.js', 'trips.js', 'setup.js', 'router.js'];

/** A sheet over a 2D array of values (row 0 = header). Tracks every written cell in `writes`. */
export function fakeSheet(name, data) {
  const s = { name, data, maxRows: Math.max(data.length + 5, 10), maxCols: Math.max(data[0]?.length ?? 0, 3), writes: [] };
  const lastRow = () => {
    for (let r = s.data.length; r > 0; r--) if (s.data[r - 1].some((v) => v !== '')) return r;
    return 0;
  };
  const lastCol = () => s.data.reduce((m, row) => Math.max(m, row.reduce((n, v, i) => (v !== '' ? i + 1 : n), 0)), 0);
  const cell = (r, c) => s.data[r - 1]?.[c - 1] ?? '';
  const put = (r, c, v) => {
    if (r > s.maxRows || c > s.maxCols) throw new Error(`out of bounds ${r},${c}`);
    while (s.data.length < r) s.data.push([]);
    const row = s.data[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = v;
    s.writes.push([r, c]);
  };
  const range = (r, c, nr = 1, nc = 1) => ({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r + i, c + j))),
    setValues: (v) => v.forEach((row, i) => row.forEach((x, j) => put(r + i, c + j, x))),
    setValue: (x) => put(r, c, x),
    setNumberFormat: () => {},
  });
  Object.assign(s, {
    getLastRow: lastRow,
    getLastColumn: lastCol,
    getMaxRows: () => s.maxRows,
    getMaxColumns: () => s.maxCols,
    getDataRange: () => range(1, 1, Math.max(lastRow(), 1), Math.max(lastCol(), 1)),
    getRange: range,
    insertRowsAfter: (_, n) => { s.maxRows += n; },
    insertColumnsAfter: (_, n) => { s.maxCols += n; },
    deleteRow: (r) => { s.data.splice(r - 1, 1); },
    setFrozenRows: () => {},
  });
  return s;
}

/** Loads the backend into a vm context over `sheets` ({name: fakeSheet}). Returns {ctx, get, post}. */
export function loadBackend(sheets, { now = '2026-12-09T12:00:00+07:00' } = {}) {
  let uuid = 0;
  let clock = 0;
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ SHEET_ID: 'sid', WRITE_TOKEN: 't' })[k] ?? null }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => sheets[n] ?? null }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    // Each formatDate call is one second later, so createdAt / updatedAt order is observable.
    Utilities: {
      getUuid: () => `u${++uuid}`,
      formatDate: () => now.replace(/:00\+07:00$/, `:${String(clock++ % 60).padStart(2, '0')}+07:00`),
    },
    ContentService: { MimeType: { JSON: 'j' }, createTextOutput: (str) => ({ str, setMimeType() { return this; } }) },
  });
  for (const f of FILES) vm.runInContext(readFileSync(new URL(f, DIR), 'utf8'), ctx);
  const get = (action, params = {}) => JSON.parse(ctx.doGet({ parameter: { action, ...params } }).str);
  const post = (action, payload, token = 't') => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action, token, payload }) } }).str);
  return { ctx, get, post };
}
