// Pure decision logic for the trip API. No Google services here, so it is node-testable
// (tests/backend/logic.test.js loads it with node:vm). Apps Script files share one global
// scope, so everything is a top-level `var` or function declaration.

var PLACES_HEADER_ID = 'id';
var PLACES_HEADER_STAY = 'Ở lại (phút)';
var PLACES_HEADER_STATUS = 'Trạng thái';
var PLACES_HEADER_NOTE = 'Note';
var PLACES_HEADER_MAP = 'Map';
var PLACES_HEADER_KIND = 'Kiểu';
var PLACES_ADDED_HEADERS = [PLACES_HEADER_ID, PLACES_HEADER_STAY, PLACES_HEADER_STATUS, PLACES_HEADER_KIND];

var TRIPS_SHEET = 'Trips';
var TRIPS_HEADERS = ['tripId', 'createdAt', 'startAt', 'endAt', 'restWindows', 'status', 'updatedAt'];
// Saved itineraries (spec 2026-12-11): `name` is appended to the Trips header on the first write that needs it.
var TRIPS_HEADER_NAME = 'name';
var TRIP_NAME_MAX = 80;
var TRIP_STOPS_MAX = 60;
var REST_JSON_MAX = 40000;
// A text cell starting with one of these could be read by Sheets as a formula: it is stored with a leading '.
var FORMULA_START_RE = /^[=+\-@]/;

/** Value as written to a cell: a formula-like string gets a leading apostrophe. */
function cellValue_(v) {
  return typeof v === 'string' && FORMULA_START_RE.test(v) ? "'" + v : v;
}

/** Value as read from a cell: the apostrophe added by cellValue_ is dropped. */
function cellRead_(v) {
  return typeof v === 'string' && v.charAt(0) === "'" && FORMULA_START_RE.test(v.slice(1)) ? v.slice(1) : v;
}
var TRIP_STOPS_SHEET = 'TripStops';
var TRIP_STOPS_HEADERS = ['tripId', 'seq', 'placeId', 'plannedArrive', 'plannedLeave', 'actualStartedAt', 'actualDoneAt', 'cost', 'source'];

// Note fragments that pre-fill `Trạng thái` during migration. closed_permanently wins over unverified.
var NOTE_CLOSED_MARKERS = ['bị đóng vĩnh viễn'];
var NOTE_UNVERIFIED_MARKERS = ['chưa chắc', 'không tìm thấy', 'không tìm được', 'không phải quán', 'không có quán', 'chưa xác minh', 'chưa xác nhận'];

function isEmptyCell_(v) {
  return v === null || v === undefined || String(v).trim() === '';
}

function isBlankRow_(row) {
  for (var i = 0; i < row.length; i++) if (!isEmptyCell_(row[i])) return false;
  return true;
}

function normText_(s) {
  var t = String(s === null || s === undefined ? '' : s);
  if (t.normalize) t = t.normalize('NFC');
  return t.toLowerCase();
}

function containsAny_(text, markers) {
  for (var i = 0; i < markers.length; i++) if (text.indexOf(markers[i]) !== -1) return true;
  return false;
}

function statusFromNote_(note) {
  var t = normText_(note);
  if (containsAny_(t, NOTE_CLOSED_MARKERS)) return 'closed_permanently';
  if (containsAny_(t, NOTE_UNVERIFIED_MARKERS)) return 'unverified';
  return null;
}

/**
 * What setup.migrate must do to the Places tab.
 * headers: header row; rows: data rows (row 0 = first row under the header).
 * statusUpdates[].row is the 0-based data-row index. Only rows with an empty status are planned.
 */
function migrationPlan_(headers, rows) {
  var addHeaders = [];
  for (var i = 0; i < PLACES_ADDED_HEADERS.length; i++) {
    if (headers.indexOf(PLACES_ADDED_HEADERS[i]) === -1) addHeaders.push(PLACES_ADDED_HEADERS[i]);
  }
  var statusCol = headers.indexOf(PLACES_HEADER_STATUS);
  if (statusCol === -1) statusCol = headers.length + addHeaders.indexOf(PLACES_HEADER_STATUS);
  var noteCol = headers.indexOf(PLACES_HEADER_NOTE);
  var statusUpdates = [];
  if (noteCol !== -1) {
    for (var r = 0; r < rows.length; r++) {
      if (!isEmptyCell_(rows[r][statusCol])) continue;
      var value = statusFromNote_(rows[r][noteCol]);
      if (value) statusUpdates.push({ row: r, value: value });
    }
  }
  return { addHeaders: addHeaders, statusUpdates: statusUpdates };
}

/** Data-row indices that need an id: non-blank rows whose id cell is empty. [] if there is no id column. */
function rowsMissingId_(headers, rows) {
  var idCol = headers.indexOf(PLACES_HEADER_ID);
  if (idCol === -1) return [];
  var out = [];
  for (var r = 0; r < rows.length; r++) {
    if (isEmptyCell_(rows[r][idCol]) && !isBlankRow_(rows[r])) out.push(r);
  }
  return out;
}

/**
 * URL from a =HYPERLINK("url";"label") or =HYPERLINK("url","label") formula, or null.
 * Inside the string literal a quote is escaped by doubling it ("").
 */
function extractHyperlinkUrl_(formula) {
  if (typeof formula !== 'string') return null;
  var m = /^\s*=\s*HYPERLINK\s*\(\s*"((?:[^"]|"")*)"\s*(?:[;,]|\))/i.exec(formula);
  if (!m) return null;
  var url = m[1].replace(/""/g, '"');
  return url === '' ? null : url;
}

/** Map column value for places.list: rich-text link, then the formula's URL, then the raw value. */
function pickMapValue_(linkUrl, formula, raw) {
  if (!isEmptyCell_(linkUrl)) return String(linkUrl);
  var fromFormula = extractHyperlinkUrl_(formula);
  if (fromFormula) return fromFormula;
  return raw === null || raw === undefined ? '' : String(raw);
}

function isStaleTrip_(tripRow) {
  return !tripRow || tripRow.status !== 'active';
}

/** ISO 8601 date-time with an explicit offset (Z or ±hh:mm) that Date can parse. */
function isoOk_(s) {
  if (typeof s !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s)) return false;
  return !isNaN(Date.parse(s));
}

function isPlainObject_(o) {
  return o !== null && typeof o === 'object' && !Array.isArray(o);
}

function nonEmptyString_(s) {
  return typeof s === 'string' && s.trim() !== '';
}

function isPositiveInt_(n) {
  return typeof n === 'number' && isFinite(n) && Math.floor(n) === n && n >= 1;
}

/** StopInput = {placeId, plannedArrive, plannedLeave}. Returns error text or null. */
function validateStopInput_(obj) {
  if (!isPlainObject_(obj)) return 'stop must be an object';
  if (!nonEmptyString_(obj.placeId)) return 'placeId is required';
  if (!isoOk_(obj.plannedArrive)) return 'plannedArrive must be an ISO date-time with offset';
  if (!isoOk_(obj.plannedLeave)) return 'plannedLeave must be an ISO date-time with offset';
  return null;
}

function validateStops_(stops, allowEmpty) {
  if (!Array.isArray(stops)) return 'stops must be an array';
  if (!allowEmpty && stops.length === 0) return 'stops must not be empty';
  for (var i = 0; i < stops.length; i++) {
    var err = validateStopInput_(stops[i]);
    if (err) return 'stops[' + i + ']: ' + err;
  }
  return null;
}

/** Optional trip name: absent/null, or a string of at most TRIP_NAME_MAX characters once trimmed. */
function validateTripName_(name) {
  if (name === undefined || name === null) return null;
  if (typeof name !== 'string') return 'name must be a string';
  if (name.trim().length > TRIP_NAME_MAX) return 'name must be at most ' + TRIP_NAME_MAX + ' characters';
  return null;
}

/** Trimmed name, or 'Chuyến dd/mm' from the trip's start (its local date as written in the ISO string). */
function tripNameOrDefault_(name, startAt) {
  var t = name === undefined || name === null ? '' : String(name).trim();
  if (t) return t;
  var m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(startAt || ''));
  return m ? 'Chuyến ' + m[2] + '/' + m[1] : 'Chuyến';
}

/** trips.create payload {startAt, endAt, rest, stops, name?}. */
function validateCreatePayload_(p) {
  if (!isPlainObject_(p)) return 'payload must be an object';
  var nameErr = validateTripName_(p.name);
  if (nameErr) return nameErr;
  if (!isoOk_(p.startAt)) return 'startAt must be an ISO date-time with offset';
  if (!isoOk_(p.endAt)) return 'endAt must be an ISO date-time with offset';
  if (Date.parse(p.endAt) <= Date.parse(p.startAt)) return 'endAt must be after startAt';
  if (JSON.stringify(p.rest === undefined ? null : p.rest).length > REST_JSON_MAX) return 'rest is too large';
  if (Array.isArray(p.stops) && p.stops.length > TRIP_STOPS_MAX) return 'at most ' + TRIP_STOPS_MAX + ' stops';
  return validateStops_(p.stops, false);
}

/** trips.save {tripId?, name, startAt, endAt, rest, stops}: as trips.create, tripId absent (new) or a string. */
function validateSavePayload_(p) {
  if (isPlainObject_(p) && p.tripId !== undefined && !nonEmptyString_(p.tripId)) return 'tripId must be a non-empty string';
  return validateCreatePayload_(p);
}

/** trips.delete: deleted/unknown -> not_found, active -> active_trip (end it first), else null (allowed). */
function deleteError_(tripRow) {
  if (!tripRow || tripRow.status === 'deleted') return 'not_found';
  if (tripRow.status === 'active') return 'active_trip';
  return null;
}

/** trips.list items: every trip but deleted, newest (createdAt) first, with a display name and stop count. */
function listTrips_(tripRows, stopRows) {
  var counts = {};
  for (var i = 0; i < stopRows.length; i++) {
    var id = String(stopRows[i].tripId);
    counts[id] = (counts[id] || 0) + 1;
  }
  var out = [];
  for (var j = 0; j < tripRows.length; j++) {
    var t = tripRows[j];
    if (t.status === 'deleted' || isEmptyCell_(t.tripId)) continue;
    out.push({
      tripId: t.tripId,
      name: tripNameOrDefault_(t.name, t.startAt),
      startAt: t.startAt,
      endAt: t.endAt,
      status: t.status,
      stopCount: counts[String(t.tripId)] || 0,
      updatedAt: t.updatedAt,
      _created: Date.parse(String(t.createdAt)) || 0,
      _row: j,
    });
  }
  out.sort(function (a, b) { return b._created - a._created || b._row - a._row; });
  return out.map(function (t) { delete t._created; delete t._row; return t; });
}

/**
 * 1-based sheet row ranges [start, count] covering the given 0-based data-row indices, bottom-up, so deleting
 * them in order never shifts a range still to delete.
 */
function deleteRanges_(indices) {
  var rows = indices.map(function (i) { return i + 2; }).sort(function (a, b) { return b - a; });
  var out = [];
  for (var k = 0; k < rows.length; k++) {
    var last = out[out.length - 1];
    if (last && rows[k] === last[0] - 1) { last[0] = rows[k]; last[1]++; }
    else if (!last || rows[k] !== last[0]) out.push([rows[k], 1]);
  }
  return out;
}

/** Header names of `wanted` missing from `headers` (in order). */
function missingHeaders_(headers, wanted) {
  return wanted.filter(function (h) { return headers.indexOf(h) === -1; });
}

/** trips.startStop {tripId, seq, at} / trips.completeStop {tripId, seq, at, cost}. */
function validateStopActionPayload_(p, withCost) {
  if (!isPlainObject_(p)) return 'payload must be an object';
  if (!nonEmptyString_(p.tripId)) return 'tripId is required';
  if (!isPositiveInt_(p.seq)) return 'seq must be a positive integer';
  if (!isoOk_(p.at)) return 'at must be an ISO date-time with offset';
  if (withCost && p.cost !== null && p.cost !== undefined) {
    if (typeof p.cost !== 'number' || !isFinite(p.cost) || p.cost < 0) return 'cost must be a non-negative number or null';
  }
  return null;
}

/** trips.replaceRemainingStops {tripId, afterSeq, stops}. An empty tail is allowed. */
function validateReplacePayload_(p) {
  if (!isPlainObject_(p)) return 'payload must be an object';
  if (!nonEmptyString_(p.tripId)) return 'tripId is required';
  if (!(p.afterSeq === 0 || isPositiveInt_(p.afterSeq))) return 'afterSeq must be a non-negative integer';
  return validateStops_(p.stops, true);
}

function validateTripIdPayload_(p) {
  if (!isPlainObject_(p)) return 'payload must be an object';
  if (!nonEmptyString_(p.tripId)) return 'tripId is required';
  return null;
}

function rowsToObjects_(headers, rows) {
  var out = [];
  for (var r = 0; r < rows.length; r++) {
    var o = {};
    for (var c = 0; c < headers.length; c++) o[headers[c]] = cellRead_(rows[r][c]);
    out.push(o);
  }
  return out;
}

function objectToRow_(headers, obj) {
  var row = [];
  for (var c = 0; c < headers.length; c++) {
    var v = obj[headers[c]];
    row.push(v === undefined || v === null ? '' : cellValue_(v));
  }
  return row;
}

/** TripStops rows (as objects) for new stops: seq startSeq.., first gets firstSource, the rest 'plan'. */
function newStopRows_(tripId, startSeq, stops, firstSource) {
  var out = [];
  for (var i = 0; i < stops.length; i++) {
    out.push({
      tripId: tripId,
      seq: startSeq + i,
      placeId: stops[i].placeId,
      plannedArrive: stops[i].plannedArrive,
      plannedLeave: stops[i].plannedLeave,
      actualStartedAt: '',
      actualDoneAt: '',
      cost: '',
      source: i === 0 ? firstSource : 'plan',
    });
  }
  return out;
}

/** Indices of stop rows replaceRemainingStops deletes: this trip, seq > afterSeq, not done. */
function rowsToDeleteForReplace_(rows, tripId, afterSeq) {
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r.tripId === tripId && Number(r.seq) > afterSeq && isEmptyCell_(r.actualDoneAt)) out.push(i);
  }
  return out;
}

/** {placeId: cost} from the stop with the latest actualDoneAt per place, among stops with a cost. */
function lastCostByPlace_(rows) {
  var best = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (isEmptyCell_(r.placeId) || isEmptyCell_(r.cost) || isEmptyCell_(r.actualDoneAt)) continue;
    var cost = Number(r.cost);
    var at = Date.parse(String(r.actualDoneAt));
    if (!isFinite(cost) || isNaN(at)) continue;
    var key = String(r.placeId);
    if (!Object.prototype.hasOwnProperty.call(best, key) || at >= best[key].at) best[key] = { at: at, cost: cost };
  }
  var out = {};
  for (var k in best) if (Object.prototype.hasOwnProperty.call(best, k)) out[k] = best[k].cost;
  return out;
}

function tripRowToApi_(row) {
  var out = {};
  for (var k in row) if (Object.prototype.hasOwnProperty.call(row, k)) out[k] = row[k];
  var rest = null;
  if (!isEmptyCell_(row.restWindows)) {
    try { rest = JSON.parse(String(row.restWindows)); } catch (e) { rest = null; }
  }
  out.restWindows = rest;
  out.name = tripNameOrDefault_(row.name, row.startAt);
  return out;
}

function stopRowToApi_(row) {
  var out = {};
  for (var k in row) if (Object.prototype.hasOwnProperty.call(row, k)) out[k] = row[k];
  out.seq = Number(row.seq);
  out.cost = isEmptyCell_(row.cost) ? null : Number(row.cost);
  return out;
}
