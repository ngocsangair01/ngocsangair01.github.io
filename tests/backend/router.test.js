import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../backend/trip-api/router.js', import.meta.url), 'utf8');

function load() {
  const ctx = {
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(str) {
        return { str, setMimeType(m) { this.mime = m; return this; }, getContent() { return this.str; } };
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (k) => (k === 'WRITE_TOKEN' ? 't' : null) }),
    },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx;
}

const out = (o) => JSON.parse(o.getContent());
const post = (body) => ({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });

test('GET system.ping', () => {
  const c = load();
  assert.deepEqual(out(c.doGet({ parameter: { action: 'system.ping' } })), { ok: true, data: { pong: true }, version: 1 });
});

test('POST system.ping with valid token', () => {
  const c = load();
  assert.deepEqual(out(c.doPost(post({ action: 'system.ping', token: 't', payload: {} }))), { ok: true, data: { pong: true }, version: 1 });
});

test('POST system.ping with bad token', () => {
  const c = load();
  assert.deepEqual(out(c.doPost(post({ action: 'system.ping', token: 'x', payload: {} }))), { ok: false, error: 'unauthorized', version: 1 });
});

test('unknown action', () => {
  const c = load();
  assert.deepEqual(out(c.doGet({ parameter: { action: 'nope' } })), { ok: false, error: 'unknown_action', version: 1 });
  assert.deepEqual(out(c.doPost(post({ action: 'nope', token: 't' }))), { ok: false, error: 'unknown_action', version: 1 });
});

test('non-JSON POST body yields ok:false without stack trace', () => {
  const c = load();
  const raw = c.doPost(post('not json {')).getContent();
  const r = JSON.parse(raw);
  assert.equal(r.ok, false);
  assert.equal(r.version, 1);
  assert.doesNotMatch(raw, /\bat \S+|stack|\.js:\d+/i);
});

test('routes are registered by method with the expected auth', () => {
  const c = load();
  const auth = (m) => Object.fromEntries(Object.entries(c.ROUTES[m]).map(([k, r]) => [k, r.auth]));
  assert.deepEqual(auth('GET'), { 'system.ping': false, 'places.list': false, 'trips.getActive': false, 'trips.list': false, 'trips.get': false });
  assert.deepEqual(auth('POST'), {
    'system.ping': true,
    'trips.create': true,
    'trips.startStop': true,
    'trips.completeStop': true,
    'trips.replaceRemainingStops': true,
    'trips.finish': true,
    'trips.save': true,
    'trips.activate': true,
    'trips.delete': true,
    'setup.migrate': true,
  });
});

test('write actions require the token before touching the sheet', () => {
  const c = load();
  for (const action of ['trips.create', 'trips.finish', 'setup.migrate']) {
    assert.deepEqual(out(c.doPost(post({ action, token: 'x', payload: {} }))), { ok: false, error: 'unauthorized', version: 1 });
  }
});

test('write actions are not reachable over GET', () => {
  const c = load();
  assert.deepEqual(out(c.doGet({ parameter: { action: 'trips.create' } })), { ok: false, error: 'unknown_action', version: 1 });
});
