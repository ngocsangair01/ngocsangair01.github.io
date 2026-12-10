// trips.* actions over the Trips and TripStops tabs. Validation and selection rules are in logic.js.
// Saved itineraries (spec 2026-12-11): trips.list / get / save / activate / delete; status planned / deleted.

function readTrips_() {
  return readObjects_(tableSheet_(TRIPS_SHEET));
}

function readStops_() {
  return readObjects_(tableSheet_(TRIP_STOPS_SHEET));
}

function findIndex_(rows, pred) {
  for (var i = 0; i < rows.length; i++) if (pred(rows[i])) return i;
  return -1;
}

/** Index of the trip, or throws not_found / stale_trip. */
function requireActiveTrip_(trips, tripId) {
  var i = findIndex_(trips.rows, function (t) { return t.tripId === tripId; });
  if (i === -1) throw new Error('not_found');
  if (isStaleTrip_(trips.rows[i])) throw new Error('stale_trip');
  return i;
}

function touchTrip_(trips, index, values) {
  var now = nowIso_();
  values.updatedAt = now;
  setCells_(trips.sheet, trips.headers, index, values);
  return now;
}

function tripsGetActive_() {
  var trips = readTrips_();
  var stops = readStops_();
  var active = null;
  for (var i = trips.rows.length - 1; i >= 0; i--) {
    if (!isStaleTrip_(trips.rows[i])) { active = trips.rows[i]; break; }
  }
  var tripStops = active
    ? stops.rows
        .filter(function (s) { return s.tripId === active.tripId; })
        .map(stopRowToApi_)
        .sort(function (a, b) { return a.seq - b.seq; })
    : [];
  return { trip: active ? tripRowToApi_(active) : null, stops: tripStops, lastCostByPlace: lastCostByPlace_(stops.rows) };
}

/** Trips table for a write: the `name` header is appended first when the sheet predates it. */
function readTripsForWrite_() {
  var trips = readTrips_();
  trips.headers = ensureHeaders_(trips.sheet, trips.headers, [TRIPS_HEADER_NAME]);
  return trips;
}

// Every active trip becomes abandoned (one Chuyến đang đi at a time).
function abandonActive_(trips, now) {
  for (var i = 0; i < trips.rows.length; i++) {
    if (trips.rows[i].status === 'active') setCells_(trips.sheet, trips.headers, i, { status: 'abandoned', updatedAt: now });
  }
}

function newTripRow_(p, status, now) {
  return {
    tripId: Utilities.getUuid(),
    createdAt: now,
    startAt: p.startAt,
    endAt: p.endAt,
    restWindows: JSON.stringify(p.rest === undefined ? null : p.rest),
    status: status,
    updatedAt: now,
    name: tripNameOrDefault_(p.name, p.startAt),
  };
}

function tripsCreate_(p) {
  requireValid_(validateCreatePayload_(p));
  return withScriptLock_(function () {
    var trips = readTripsForWrite_();
    var stops = readStops_();
    var now = nowIso_();
    abandonActive_(trips, now);
    var row = newTripRow_(p, 'active', now);
    appendObjects_(trips.sheet, trips.headers, [row]);
    appendObjects_(stops.sheet, stops.headers, newStopRows_(row.tripId, 1, p.stops, 'plan'));
    return { tripId: row.tripId, updatedAt: now };
  });
}

// Index of a trip that is not deleted, or throws not_found.
function requireVisibleTrip_(trips, tripId) {
  var i = findIndex_(trips.rows, function (t) { return t.tripId === tripId; });
  if (i === -1 || trips.rows[i].status === 'deleted') throw new Error('not_found');
  return i;
}

function stopsOfTrip_(stopRows, tripId) {
  return stopRows
    .filter(function (s) { return s.tripId === tripId; })
    .map(stopRowToApi_)
    .sort(function (a, b) { return a.seq - b.seq; });
}

function tripsList_() {
  return listTrips_(readTrips_().rows, readStops_().rows);
}

function tripsGet_(p) {
  requireValid_(validateTripIdPayload_(p));
  var trips = readTrips_();
  var i = requireVisibleTrip_(trips, p.tripId);
  return { trip: tripRowToApi_(trips.rows[i]), stops: stopsOfTrip_(readStops_().rows, p.tripId) };
}

/** New planned trip (no tripId) or overwrite of a planned one: its own TripStops rows only are replaced. */
function tripsSave_(p) {
  requireValid_(validateSavePayload_(p));
  return withScriptLock_(function () {
    var trips = readTripsForWrite_();
    var stops = readStops_();
    var now = nowIso_();
    if (p.tripId === undefined) {
      var row = newTripRow_(p, 'planned', now);
      appendObjects_(trips.sheet, trips.headers, [row]);
      appendObjects_(stops.sheet, stops.headers, newStopRows_(row.tripId, 1, p.stops, 'plan'));
      return { tripId: row.tripId, updatedAt: now };
    }
    var ti = requireVisibleTrip_(trips, p.tripId);
    if (trips.rows[ti].status !== 'planned') throw new Error('not_editable');
    // Bottom-up so earlier deletions do not shift the rows still to delete.
    for (var i = stops.rows.length - 1; i >= 0; i--) {
      if (stops.rows[i].tripId === p.tripId) stops.sheet.deleteRow(i + 2);
    }
    appendObjects_(stops.sheet, stops.headers, newStopRows_(p.tripId, 1, p.stops, 'plan'));
    setCells_(trips.sheet, trips.headers, ti, {
      startAt: p.startAt,
      endAt: p.endAt,
      restWindows: JSON.stringify(p.rest === undefined ? null : p.rest),
      name: tripNameOrDefault_(p.name, p.startAt),
      updatedAt: now,
    });
    return { tripId: p.tripId, updatedAt: now };
  });
}

/** planned -> active (Bắt đầu chuyến này); the active trip, if any, becomes abandoned. */
function tripsActivate_(p) {
  requireValid_(validateTripIdPayload_(p));
  return withScriptLock_(function () {
    var trips = readTrips_();
    var ti = requireVisibleTrip_(trips, p.tripId);
    if (trips.rows[ti].status !== 'planned') throw new Error('not_editable');
    var now = nowIso_();
    abandonActive_(trips, now);
    setCells_(trips.sheet, trips.headers, ti, { status: 'active', updatedAt: now });
    return { tripId: p.tripId, updatedAt: now };
  });
}

/** Hides a trip (status deleted; rows stay). An active trip must be ended first. */
function tripsDelete_(p) {
  requireValid_(validateTripIdPayload_(p));
  return withScriptLock_(function () {
    var trips = readTrips_();
    var ti = findIndex_(trips.rows, function (t) { return t.tripId === p.tripId; });
    var err = deleteError_(ti === -1 ? null : trips.rows[ti]);
    if (err) throw new Error(err);
    var now = nowIso_();
    setCells_(trips.sheet, trips.headers, ti, { status: 'deleted', updatedAt: now });
    return { tripId: p.tripId, updatedAt: now };
  });
}

function updateStop_(p, values) {
  return withScriptLock_(function () {
    var trips = readTrips_();
    var ti = requireActiveTrip_(trips, p.tripId);
    var stops = readStops_();
    var si = findIndex_(stops.rows, function (s) { return s.tripId === p.tripId && Number(s.seq) === p.seq; });
    if (si === -1) throw new Error('not_found');
    setCells_(stops.sheet, stops.headers, si, values);
    return { tripId: p.tripId, seq: p.seq, updatedAt: touchTrip_(trips, ti, {}) };
  });
}

function tripsStartStop_(p) {
  requireValid_(validateStopActionPayload_(p, false));
  return updateStop_(p, { actualStartedAt: p.at });
}

function tripsCompleteStop_(p) {
  requireValid_(validateStopActionPayload_(p, true));
  var cost = p.cost === null || p.cost === undefined ? '' : p.cost;
  return updateStop_(p, { actualDoneAt: p.at, cost: cost });
}

function tripsReplaceRemainingStops_(p) {
  requireValid_(validateReplacePayload_(p));
  return withScriptLock_(function () {
    var trips = readTrips_();
    var ti = requireActiveTrip_(trips, p.tripId);
    var stops = readStops_();
    var del = rowsToDeleteForReplace_(stops.rows, p.tripId, p.afterSeq);
    // Bottom-up so earlier deletions do not shift the rows still to delete.
    for (var i = del.length - 1; i >= 0; i--) stops.sheet.deleteRow(del[i] + 2);
    appendObjects_(stops.sheet, stops.headers, newStopRows_(p.tripId, p.afterSeq + 1, p.stops, 'user_override'));
    return { tripId: p.tripId, updatedAt: touchTrip_(trips, ti, {}) };
  });
}

function tripsFinish_(p) {
  requireValid_(validateTripIdPayload_(p));
  return withScriptLock_(function () {
    var trips = readTrips_();
    var ti = requireActiveTrip_(trips, p.tripId);
    return { tripId: p.tripId, updatedAt: touchTrip_(trips, ti, { status: 'done' }) };
  });
}
