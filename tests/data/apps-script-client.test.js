import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, ApiError, NetworkError } from '../../trip/js/data/apps-script-client.js';
import { jsonResponse } from './helpers.js';

const URL0 = 'https://script.example/exec';

test('empty url -> not_configured without calling fetch', async () => {
  let called = false;
  const c = createClient({ fetch: () => { called = true; }, url: '' });
  await assert.rejects(c.get('x'), (e) => e instanceof ApiError && e.code === 'not_configured');
  await assert.rejects(c.post('x', {}), (e) => e.code === 'not_configured');
  assert.equal(called, false);
});

test('get builds the url, merging with an existing query', async () => {
  const seen = [];
  const fetch = async (u) => { seen.push(u); return jsonResponse({ ok: true, data: 1, version: 1 }); };
  const c = createClient({ fetch, url: `${URL0}?a=1` });
  assert.equal(await c.get('places.list', { q: 'a b', skip: undefined }), 1);
  const u = new URL(seen[0]);
  assert.equal(u.searchParams.get('a'), '1');
  assert.equal(u.searchParams.get('action'), 'places.list');
  assert.equal(u.searchParams.get('q'), 'a b');
  assert.equal(u.searchParams.has('skip'), false);
});

test('post sends text/plain body with token, never in the url', async () => {
  let call;
  const fetch = async (u, init) => { call = { u, init }; return jsonResponse({ ok: true, data: { x: 1 }, version: 1 }); };
  const c = createClient({ fetch, url: URL0, getToken: () => 'sekret' });
  assert.deepEqual(await c.post('trips.finish', { tripId: 't' }), { x: 1 });
  assert.equal(call.u, URL0);
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.deepEqual(JSON.parse(call.init.body), { action: 'trips.finish', token: 'sekret', payload: { tripId: 't' } });
  assert.ok(!call.u.includes('sekret'));
});

test('ok:false -> ApiError(code)', async () => {
  const c = createClient({ fetch: async () => jsonResponse({ ok: false, error: 'stale_trip', version: 1 }), url: URL0 });
  await assert.rejects(c.post('a', {}), (e) => e instanceof ApiError && e.code === 'stale_trip');
});

test('fetch rejection, non-2xx and non-JSON -> NetworkError', async () => {
  const rejecting = createClient({ fetch: async () => { throw new TypeError('Failed to fetch'); }, url: URL0 });
  await assert.rejects(rejecting.get('a'), (e) => e instanceof NetworkError);
  const http = createClient({ fetch: async () => jsonResponse({}, 500), url: URL0 });
  await assert.rejects(http.get('a'), (e) => e instanceof NetworkError);
  const html = createClient({ fetch: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }), url: URL0 });
  await assert.rejects(html.post('a', {}), (e) => e instanceof NetworkError);
});
