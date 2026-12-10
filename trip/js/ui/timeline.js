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
 * (e.g. "Về ngủ" closes its day) unless it belongs to a later trip day without stops, which gets its own section;
 * free time is only shown inside one day and when no marker splits the gap.
 */
export function buildTimeline(plan) {
  const sections = [];
  const markers = [...(plan.markers ?? [])];
  let current = null;
  const open = (index, date) => {
    current = { index, date, rows: [] };
    sections.push(current);
  };
  // A marker of a later trip day (marker.day) than the current section opens that day's section, so a
  // day without stops (e.g. a leaving day with only checkout and "Lên đường về") still has its heading.
  const take = (marker) => {
    if (!current || (marker.day != null && marker.day > current.index)) open(marker.day ?? 0, marker.at);
    current.rows.push({ type: 'marker', marker });
  };
  const flush = (until, beforeDay = null) => {
    const due = (m) => m.at <= until && (beforeDay === null || (m.day != null && m.day < beforeDay));
    while (markers.length && due(markers[0])) take(markers.shift());
  };
  let prev = null;
  let prevDay = null;
  for (const day of plan.days) {
    if (prev) flush(prev.leaveAt);
    if (day.stops.length) flush(day.stops[0].arriveAt, day.index); // markers of days without stops in between
    open(day.index, day.stops[0]?.arriveAt ?? null);
    for (const stop of day.stops) {
      const before = markers.length;
      flush(stop.arriveAt);
      if (prev) {
        if (stop.travelMin > 0) current.rows.push({ type: 'travel', min: stop.travelMin });
        const idle = idleMinutes(prev, stop);
        if (prevDay === day.index && markers.length === before && idle >= MIN_IDLE_SHOWN) current.rows.push({ type: 'idle', min: idle });
      }
      current.rows.push({ type: 'stop', stop });
      prev = stop;
      prevDay = day.index;
    }
  }
  if (current) flush(new Date(8.64e15));
  return sections;
}
