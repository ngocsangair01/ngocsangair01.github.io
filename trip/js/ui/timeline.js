// Plan detail timeline (spec "Giao diện"): the plan's stops and markers grouped into trip-day sections, with
// travel and free-time rows between stops. Pure, so the order rules are unit-tested.
import { idleMinutes } from './format.js';

const MIN_IDLE_SHOWN = 10;

export const MARKER_ICONS = {
  arrive: '🚆',
  checkin: '🏨',
  rest: '🏨',
  rest_end: '⏰',
  checkout: '🏨',
  sleep: '😴',
  leave: '🚆',
};

/**
 * plan -> [{index, date, rows}] where rows are {type: 'stop', stop} | {type: 'marker', marker}
 * | {type: 'travel', min} | {type: 'idle', min}. A marker lands in the section of the stops before it
 * (e.g. "Về ngủ" closes its day); free time is only shown inside one day and when no marker splits the gap.
 */
export function buildTimeline(plan) {
  const sections = [];
  const markers = [...(plan.markers ?? [])];
  let rows = null;
  const flush = (until) => {
    while (markers.length && markers[0].at <= until) rows.push({ type: 'marker', marker: markers.shift() });
  };
  let prev = null;
  let prevDay = null;
  for (const day of plan.days) {
    if (prev) flush(prev.leaveAt);
    rows = [];
    sections.push({ index: day.index, date: day.stops[0]?.arriveAt ?? null, rows });
    for (const stop of day.stops) {
      const before = markers.length;
      flush(stop.arriveAt);
      if (prev) {
        if (stop.travelMin > 0) rows.push({ type: 'travel', min: stop.travelMin });
        const idle = idleMinutes(prev, stop);
        if (prevDay === day.index && markers.length === before && idle >= MIN_IDLE_SHOWN) rows.push({ type: 'idle', min: idle });
      }
      rows.push({ type: 'stop', stop });
      prev = stop;
      prevDay = day.index;
    }
  }
  if (rows) flush(new Date(8.64e15));
  return sections;
}
