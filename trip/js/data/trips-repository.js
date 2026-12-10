import { isoVnOrString, toIsoVn } from './iso.js';

const toStopInput = (s) => ({
  placeId: s.placeId,
  plannedArrive: toIsoVn(s.arriveAt),
  plannedLeave: toIsoVn(s.leaveAt),
});

const tripInput = ({ name, startAt, endAt, rest, stops }) => ({
  ...(name !== undefined ? { name } : {}),
  startAt: toIsoVn(startAt),
  endAt: toIsoVn(endAt),
  rest,
  stops: stops.map(toStopInput),
});

/**
 * createTripsRepository({client, queue}). Reads and create() go straight to the API
 * (create needs the returned tripId); every other write is queued and flushed.
 */
export function createTripsRepository({ client, queue }) {
  const queued = async (action, payload) => {
    await queue.enqueue(action, payload);
    queue.flush().catch(() => {}); // best effort; the item stays queued on failure
  };

  return {
    getActive() {
      return client.get('trips.getActive');
    },
    create({ name, startAt, endAt, rest, stops }) {
      return client.post('trips.create', tripInput({ name, startAt, endAt, rest, stops }));
    },
    // Saved itineraries (spec 2026-12-11): straight to the API (the user waits for the result).
    list() {
      return client.get('trips.list');
    },
    get(tripId) {
      return client.get('trips.get', { tripId });
    },
    save({ tripId, name, startAt, endAt, rest, stops }) {
      return client.post('trips.save', { ...(tripId ? { tripId } : {}), ...tripInput({ name, startAt, endAt, rest, stops }) });
    },
    activate(tripId) {
      return client.post('trips.activate', { tripId });
    },
    remove(tripId) {
      return client.post('trips.delete', { tripId });
    },
    startStop({ tripId, seq, at }) {
      return queued('trips.startStop', { tripId, seq, at: isoVnOrString(at) });
    },
    completeStop({ tripId, seq, at, cost }) {
      return queued('trips.completeStop', { tripId, seq, at: isoVnOrString(at), cost });
    },
    replaceRemainingStops({ tripId, afterSeq, stops }) {
      return queued('trips.replaceRemainingStops', { tripId, afterSeq, stops: stops.map(toStopInput) });
    },
    finish(tripId) {
      return queued('trips.finish', { tripId });
    },
  };
}
