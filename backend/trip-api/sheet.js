// Thin Google Sheets / Lock / Utilities access. Decisions live in logic.js.
// Script Properties: SHEET_ID (required), PLACES_SHEET (optional, default 'Trang tính1').

var TRIP_TZ = 'Asia/Ho_Chi_Minh';
var ISO_FORMAT = "yyyy-MM-dd'T'HH:mm:ssXXX";
var DEFAULT_PLACES_SHEET = 'Trang tính1';
var LOCK_WAIT_MS = 10000;

function spreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('not_configured');
  return SpreadsheetApp.openById(id);
}

function placesSheet_() {
  var name = PropertiesService.getScriptProperties().getProperty('PLACES_SHEET') || DEFAULT_PLACES_SHEET;
  var sheet = spreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('not_configured');
  return sheet;
}

/** Trips / TripStops tab; missing means setup.migrate has not run yet. */
function tableSheet_(name) {
  var sheet = spreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('not_migrated');
  return sheet;
}

function nowIso_() {
  return Utilities.formatDate(new Date(), TRIP_TZ, ISO_FORMAT);
}

// Cells should hold strings (they are written as plain text), but a Date that slipped in is
// returned as an ISO string with +07:00 so the API never leaks Sheets' Date serialisation.
function cellOut_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' ? Utilities.formatDate(v, TRIP_TZ, ISO_FORMAT) : v;
}

/** {headers, rows} from a tab's raw values; row 0 of `rows` is sheet row 2. */
function readTable_(sheet) {
  if (sheet.getLastRow() === 0) return { headers: [], rows: [] };
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(function (h) { return String(h); });
  var rows = values.slice(1).map(function (r) { return r.map(cellOut_); });
  return { headers: headers, rows: rows };
}

function readObjects_(sheet) {
  var t = readTable_(sheet);
  return { sheet: sheet, headers: t.headers, rows: rowsToObjects_(t.headers, t.rows) };
}

/** Appends objects as rows (by header name). Cells are text-formatted first so ISO strings stay strings. */
function appendObjects_(sheet, headers, objs) {
  if (!objs.length) return;
  var start = sheet.getLastRow() + 1;
  var needed = start + objs.length - 1 - sheet.getMaxRows();
  if (needed > 0) sheet.insertRowsAfter(sheet.getMaxRows(), needed);
  var range = sheet.getRange(start, 1, objs.length, headers.length);
  range.setNumberFormat('@');
  range.setValues(objs.map(function (o) { return objectToRow_(headers, o); }));
}

/** Writes {header: value} into data row `index` (0-based, below the header). Strings are stored as text. */
function setCells_(sheet, headers, index, values) {
  for (var key in values) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    var col = headers.indexOf(key);
    if (col === -1) throw new Error('not_migrated');
    var cell = sheet.getRange(index + 2, col + 1);
    if (typeof values[key] === 'string') cell.setNumberFormat('@');
    cell.setValue(cellValue_(values[key]));
  }
}

/**
 * Deletes the given data rows (0-based, below the header) as contiguous ranges, bottom-up. Sheets refuses to
 * delete every non-frozen row, so a blank row is added at the end first when the deletion would do that.
 */
function deleteDataRows_(sheet, indices) {
  if (!indices.length) return;
  if (sheet.getMaxRows() - indices.length <= 1) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  var ranges = deleteRanges_(indices);
  for (var i = 0; i < ranges.length; i++) sheet.deleteRows(ranges[i][0], ranges[i][1]);
}

/**
 * Appends the missing `wanted` header cells at the end of row 1 (nothing else is written) and returns the
 * resulting headers. Used for the Trips `name` column, so no migration run is needed.
 */
function ensureHeaders_(sheet, headers, wanted) {
  var add = missingHeaders_(headers, wanted);
  if (!add.length) return headers;
  var startCol = headers.length + 1;
  var extra = startCol + add.length - 1 - sheet.getMaxColumns();
  if (extra > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), extra);
  var range = sheet.getRange(1, startCol, 1, add.length);
  range.setNumberFormat('@');
  range.setValues([add]);
  return headers.concat(add);
}

/** Fills missing ids in the Places tab (call under the script lock). Returns how many were filled. */
function fillMissingIds_(sheet) {
  var t = readTable_(sheet);
  var missing = rowsMissingId_(t.headers, t.rows);
  var idCol = t.headers.indexOf(PLACES_HEADER_ID);
  for (var i = 0; i < missing.length; i++) {
    sheet.getRange(missing[i] + 2, idCol + 1).setValue(Utilities.getUuid());
  }
  return missing.length;
}

function withScriptLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOCK_WAIT_MS);
  } catch (e) {
    throw new Error('busy');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/** Throws 'bad_request' when a logic.js validator returned an error text. */
function requireValid_(errorText) {
  if (errorText) throw new Error('bad_request');
}
