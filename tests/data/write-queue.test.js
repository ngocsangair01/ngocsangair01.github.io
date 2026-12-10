import test from 'node:test';
import assert from 'node:assert/strict';
import { createWriteQueue } from '../../trip/js/data/write-queue.js';
import { createTripsRepository } from '../../trip/js/data/trips-repository.js';
import { createLocalTripsRepository } from '../../trip/js/data/local-trips-repository.js';
import { ApiError, NetworkError } from '../../trip/js/data/apps-script-client.js';
import { memoryStorage, throwingStorage } from './helpers.js';

const scriptedClient = (script) => {
  const calls = [];
  return {
    calls,
    post: async (action, payload) => {
      calls.push({ action, payload });
      const r = script.shift();
      if (r instanceof Error) throw r;
      return r ?? {};
    },
  };
};

test('keeps the item after NetworkError, removes it after success', async () => {
  const client = scriptedClient([new NetworkError(), {}]);
  const q = createWriteQueue({ client, storage: memoryStorage() });
  await q.enqueue('trips.finish', { tripId: 't' });
  assert.equal(q.size(), 1);
  await q.flush();
  assert.equal(q.size(), 1);
  await q.flush();
  assert.equal(q.size(), 0);
  assert.equal(client.calls.length, 2);
});

test('flush is FIFO and stops at the first NetworkError', async () => {
  const client = scriptedClient([{}, new NetworkError(), {}, {}]);
  const q = createWriteQueue({ client, storage: memoryStorage() });
  for (const n of [1, 2, 3]) await q.enqueue('a', { n });
  await q.flush();
  assert.deepEqual(client.calls.map((c) => c.payload.n), [1, 2]);
  assert.equal(q.size(), 2);
  await q.flush();
  assert.deepEqual(client.calls.map((c) => c.payload.n), [1, 2, 2, 3]);
  assert.equal(q.size(), 0);
});

test('stale_trip drops the item and calls onDrop once; later items continue', async () => {
  const dropped = [];
  const client = scriptedClient([new ApiError('stale_trip'), {}]);
  const q = createWriteQueue({ client, storage: memoryStorage(), onDrop: (item, err) => dropped.push([item, err]) });
  await q.enqueue('a', { n: 1 });
  await q.enqueue('a', { n: 2 });
  await q.flush();
  assert.equal(q.size(), 0);
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0][0].payload.n, 1);
  assert.equal(dropped[0][1].code, 'stale_trip');
  assert.equal(client.calls.length, 2);
});

for (const code of ['busy', 'unauthorized', 'not_configured', 'internal_error', 'not_migrated', 'something_new']) {
  test(`ApiError ${code} keeps the item and stops the flush`, async () => {
    const dropped = [];
    const storage = memoryStorage();
    const client = scriptedClient([new ApiError(code)]);
    const q = createWriteQueue({ client, storage, onDrop: (i) => dropped.push(i) });
    await q.enqueue('a', { n: 1 });
    await q.enqueue('a', { n: 2 });
    await q.flush();
    assert.equal(client.calls.length, 1);
    assert.deepEqual(JSON.parse(storage.getItem('trip.queue.v1')).map((i) => i.payload.n), [1, 2]);
    assert.equal(dropped.length, 0);
  });
}

for (const code of ['stale_trip', 'not_found', 'bad_request', 'unknown_action']) {
  test(`ApiError ${code} drops the item and calls onDrop`, async () => {
    const dropped = [];
    const storage = memoryStorage();
    const q = createWriteQueue({ client: scriptedClient([new ApiError(code)]), storage, onDrop: (i, e) => dropped.push(e.code) });
    await q.enqueue('a', { n: 1 });
    await q.flush();
    assert.deepEqual(JSON.parse(storage.getItem('trip.queue.v1')), []);
    assert.deepEqual(dropped, [code]);
  });
}

test('busy keeps the item for a later retry', async () => {
  const dropped = [];
  const q = createWriteQueue({ client: scriptedClient([new ApiError('busy')]), storage: memoryStorage(), onDrop: (i) => dropped.push(i) });
  await q.enqueue('a', {});
  await q.flush();
  assert.equal(q.size(), 1);
  assert.equal(dropped.length, 0);
});

test('items persist across queue instances and have id/enqueuedAt', async () => {
  const storage = memoryStorage();
  await createWriteQueue({ client: scriptedClient([]), storage }).enqueue('a', { x: 1 });
  const q2 = createWriteQueue({ client: scriptedClient([{}]), storage });
  assert.equal(q2.size(), 1);
  const item = JSON.parse(storage.getItem('trip.queue.v1'))[0];
  assert.ok(item.id && item.enqueuedAt);
  assert.equal(item.action, 'a');
  await q2.flush();
  assert.equal(q2.size(), 0);
});

test('concurrent flush calls do not double-send', async () => {
  const client = scriptedClient([{}]);
  const q = createWriteQueue({ client, storage: memoryStorage() });
  await q.enqueue('a', {});
  await Promise.all([q.flush(), q.flush()]);
  assert.equal(client.calls.length, 1);
});

test('throwing storage: queue still works in memory', async () => {
  const client = scriptedClient([{}]);
  const q = createWriteQueue({ client, storage: throwingStorage() });
  await q.enqueue('a', {});
  assert.equal(q.size(), 1);
  await q.flush();
  assert.equal(q.size(), 0);
});

test('attachOnlineListener flushes on online; no-op without addEventListener', async () => {
  const client = scriptedClient([{}]);
  const q = createWriteQueue({ client, storage: memoryStorage() });
  await q.enqueue('a', {});
  let handler;
  q.attachOnlineListener({ addEventListener: (ev, fn) => { assert.equal(ev, 'online'); handler = fn; } });
  handler();
  await q.flush();
  assert.equal(q.size(), 0);
  assert.doesNotThrow(() => q.attachOnlineListener({}));
});

test('trips repository: create goes direct with ISO +07:00 stop inputs; other writes are queued', async () => {
  const posts = [];
  const client = {
    get: async () => ({ trip: null, stops: [], lastCostByPlace: {} }),
    post: async (action, payload) => { posts.push({ action, payload }); return { tripId: 'T1' }; },
  };
  const queue = createWriteQueue({ client, storage: memoryStorage() });
  const repo = createTripsRepository({ client, queue });
  const stop = { placeId: 'p1', arriveAt: new Date('2026-12-09T01:00:00Z'), leaveAt: new Date('2026-12-09T02:00:00Z'), travelMin: 5 };
  const out = await repo.create({ startAt: new Date('2026-12-09T00:00:00Z'), endAt: new Date('2026-12-09T12:00:00Z'), rest: null, stops: [stop] });
  assert.equal(out.tripId, 'T1');
  assert.equal(queue.size(), 0);
  assert.deepEqual(posts[0], {
    action: 'trips.create',
    payload: {
      startAt: '2026-12-09T07:00:00+07:00', endAt: '2026-12-09T19:00:00+07:00', rest: null,
      stops: [{ placeId: 'p1', plannedArrive: '2026-12-09T08:00:00+07:00', plannedLeave: '2026-12-09T09:00:00+07:00' }],
    },
  });
  await repo.replaceRemainingStops({ tripId: 'T1', afterSeq: 1, stops: [stop] });
  await repo.completeStop({ tripId: 'T1', seq: 1, at: new Date('2026-12-09T03:00:00Z'), cost: 50000 });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(posts.slice(1).map((p) => p.action), ['trips.replaceRemainingStops', 'trips.completeStop']);
  assert.deepEqual(posts[1].payload.stops[0], { placeId: 'p1', plannedArrive: '2026-12-09T08:00:00+07:00', plannedLeave: '2026-12-09T09:00:00+07:00' });
  assert.equal(posts[2].payload.at, '2026-12-09T10:00:00+07:00');
  assert.equal(queue.size(), 0);
});

test('trips repository: offline writes stay queued and enqueue still resolves', async () => {
  const client = { post: async () => { throw new NetworkError(); } };
  const queue = createWriteQueue({ client, storage: memoryStorage() });
  const repo = createTripsRepository({ client, queue });
  await repo.finish('T1');
  await new Promise((r) => setImmediate(r));
  assert.equal(queue.size(), 1);
  await assert.rejects(repo.create({ startAt: new Date(), endAt: new Date(), rest: null, stops: [] }), (e) => e instanceof NetworkError);
});

test('local trips repository: create, start, complete, replace, finish', async () => {
  const storage = memoryStorage();
  const repo = createLocalTripsRepository({ storage });
  assert.equal((await repo.getActive()).trip, null);
  const mk = (id, h) => ({ placeId: id, arriveAt: new Date(Date.UTC(2026, 11, 9, h)), leaveAt: new Date(Date.UTC(2026, 11, 9, h + 1)) });
  const { tripId } = await repo.create({ startAt: new Date(Date.UTC(2026, 11, 9, 0)), endAt: new Date(Date.UTC(2026, 11, 9, 12)), rest: null, stops: [mk('a', 1), mk('b', 3)] });
  assert.ok(tripId);
  await repo.startStop({ tripId, seq: 1, at: '2026-12-09T08:00:00+07:00' });
  await repo.completeStop({ tripId, seq: 1, at: '2026-12-09T09:00:00+07:00', cost: 70000 });
  let active = await repo.getActive();
  assert.equal(active.stops[0].cost, 70000);
  assert.deepEqual(active.lastCostByPlace, { a: 70000 });
  await repo.replaceRemainingStops({ tripId, afterSeq: 1, stops: [mk('c', 5)] });
  active = await repo.getActive();
  assert.deepEqual(active.stops.map((s) => [s.seq, s.placeId]), [[1, 'a'], [2, 'c']]);
  await assert.rejects(repo.finish('other'), (e) => e.code === 'stale_trip');
  await repo.finish(tripId);
  assert.equal((await repo.getActive()).trip, null);
  assert.ok(storage.getItem('trip.localTrips.v2'));
});

test('unauthorized keeps the item and calls onUnauthorized once per flush', async () => {
  const client = scriptedClient([new ApiError('unauthorized'), new ApiError('unauthorized'), {}, {}]);
  let calls = 0;
  const q = createWriteQueue({ client, storage: memoryStorage(), onUnauthorized: () => calls++ });
  for (const n of [1, 2]) await q.enqueue('a', { n });
  await q.flush();
  assert.equal(calls, 1);
  assert.equal(q.size(), 2);
  await q.flush();
  assert.equal(calls, 2);
  await q.flush();
  assert.equal(calls, 2);
  assert.equal(q.size(), 0);
});

test('other kept errors do not call onUnauthorized', async () => {
  const client = scriptedClient([new NetworkError(), new ApiError('busy')]);
  let calls = 0;
  const q = createWriteQueue({ client, storage: memoryStorage(), onUnauthorized: () => calls++ });
  await q.enqueue('a', {});
  await q.flush();
  await q.flush();
  assert.equal(calls, 0);
});
