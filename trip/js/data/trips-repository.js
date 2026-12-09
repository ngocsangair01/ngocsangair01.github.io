import { isoVnOrString, toIsoVn } from './iso.js';

const toStopInput = (s) => ({
  placeId: s.placeId,
  plannedArrive: toIsoVn(s.arriveAt),
  plannedLeave: toIsoVn(s.leaveAt),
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
    create({ startAt, endAt, rest, stops }) {
      return client.post('trips.create', {
        startAt: toIsoVn(startAt),
        endAt: toIsoVn(endAt),
        rest,
        stops: stops.map(toStopInput),
      });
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
