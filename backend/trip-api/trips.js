// trips.* actions over the Trips and TripStops tabs. Validation and selection rules are in logic.js.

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

function tripsCreate_(p) {
  requireValid_(validateCreatePayload_(p));
  return withScriptLock_(function () {
    var trips = readTrips_();
    var stops = readStops_();
    var now = nowIso_();
    for (var i = 0; i < trips.rows.length; i++) {
      if (trips.rows[i].status === 'active') setCells_(trips.sheet, trips.headers, i, { status: 'abandoned', updatedAt: now });
    }
    var tripId = Utilities.getUuid();
    appendObjects_(trips.sheet, trips.headers, [{
      tripId: tripId,
      createdAt: now,
      startAt: p.startAt,
      endAt: p.endAt,
      restWindows: JSON.stringify(p.rest === undefined ? null : p.rest),
      status: 'active',
      updatedAt: now,
    }]);
    appendObjects_(stops.sheet, stops.headers, newStopRows_(tripId, 1, p.stops, 'plan'));
    return { tripId: tripId, updatedAt: now };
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
