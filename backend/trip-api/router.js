// Trip planner API router (Google Apps Script Web App).
// Secrets live in Script Properties (WRITE_TOKEN, SHEET_ID) - never in this file.

var API_VERSION = 1;

// Routes are keyed by HTTP method, then action: ROUTES[method][action] = {auth, handler(payload)}.
// Handlers live in places.js, trips.js and setup.js (Apps Script files share one global scope).
// system.ping exists for both: GET is open, POST requires the token (used to verify write access).
var ROUTES = {
  GET: {
    'system.ping': { auth: false, handler: function (payload) { return { pong: true }; } },
    'places.list': { auth: false, handler: function (payload) { return placesList_(); } },
    'trips.getActive': { auth: false, handler: function (payload) { return tripsGetActive_(); } },
    'trips.list': { auth: false, handler: function (payload) { return tripsList_(); } },
    'trips.get': { auth: false, handler: function (payload) { return tripsGet_(payload); } },
  },
  POST: {
    'system.ping': { auth: true, handler: function (payload) { return { pong: true }; } },
    'trips.create': { auth: true, handler: function (payload) { return tripsCreate_(payload); } },
    'trips.startStop': { auth: true, handler: function (payload) { return tripsStartStop_(payload); } },
    'trips.completeStop': { auth: true, handler: function (payload) { return tripsCompleteStop_(payload); } },
    'trips.replaceRemainingStops': { auth: true, handler: function (payload) { return tripsReplaceRemainingStops_(payload); } },
    'trips.finish': { auth: true, handler: function (payload) { return tripsFinish_(payload); } },
    'trips.save': { auth: true, handler: function (payload) { return tripsSave_(payload); } },
    'trips.activate': { auth: true, handler: function (payload) { return tripsActivate_(payload); } },
    'trips.delete': { auth: true, handler: function (payload) { return tripsDelete_(payload); } },
    'setup.migrate': { auth: true, handler: function (payload) { return setupMigrate_(); } },
  },
};

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function requireToken_(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('WRITE_TOKEN');
  if (!expected || token !== expected) throw new Error('unauthorized');
}

function dispatch_(method, action, token, payload) {
  try {
    var table = ROUTES[method];
    var route = Object.prototype.hasOwnProperty.call(table, action) ? table[action] : null;
    if (!route) throw new Error('unknown_action');
    if (route.auth) requireToken_(token);
    return json_({ ok: true, data: route.handler(payload), version: API_VERSION });
  } catch (err) {
    return json_({ ok: false, error: errorCode_(err), version: API_VERSION });
  }
}

// Only known short codes are exposed; anything else becomes 'internal_error'. Never a stack.
function errorCode_(err) {
  var msg = err && err.message ? String(err.message) : '';
  return /^[a-z_]+$/.test(msg) ? msg : 'internal_error';
}

function doGet(e) {
  var action = e && e.parameter ? e.parameter.action : undefined;
  return dispatch_('GET', action, undefined, e && e.parameter);
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    return dispatch_('POST', body.action, body.token, body.payload);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request', version: API_VERSION });
  }
}
