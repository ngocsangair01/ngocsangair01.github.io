import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, MARKER_ICONS } from '../../trip/js/ui/timeline.js';

const at = (hhmm, day = 11) => new Date(`2026-12-${day}T${hhmm}:00+07:00`);
const stop = (placeId, from, to, travelMin = 0, day = 11) => ({ placeId, arriveAt: at(from, day), leaveAt: at(to, day), travelMin, warnings: [] });
const marker = (kind, hhmm, label, day = 11) => ({ kind, at: at(hhmm, day), label });
const kinds = (rows) => rows.map((r) => (r.type === 'marker' ? `m:${r.marker.kind}` : r.type === 'stop' ? `s:${r.stop.placeId}` : `${r.type}:${r.min}`));

test('one section per trip day with markers, travel, idle and stops in time order', () => {
  const plan = {
    days: [
      { index: 0, stops: [stop('a', '10:30', '11:30'), stop('b', '12:00', '12:45', 15), stop('c', '17:00', '18:00', 10)] },
      { index: 1, stops: [stop('d', '08:00', '08:45', 0, 12), stop('e', '12:00', '13:00', 14, 12)] },
    ],
    markers: [
      marker('arrive', '09:30', 'Đến nơi'),
      marker('checkin', '14:00', 'Nhận phòng & nghỉ'),
      marker('rest_end', '17:00', 'Hết giờ nghỉ'),
      marker('sleep', '18:00', 'Về ngủ'),
      marker('checkout', '12:00', 'Trả phòng', 12),
      marker('leave', '15:00', 'Lên đường về', 12),
    ],
  };
  const sections = buildTimeline(plan);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].index, 0);
  assert.equal(sections[0].date.getDate(), 11);
  assert.deepEqual(kinds(sections[0].rows), ['m:arrive', 's:a', 'travel:15', 'idle:15', 's:b', 'm:checkin', 'm:rest_end', 'travel:10', 's:c', 'm:sleep']);
  // Across days the gap is not free time; checkout falls before lunch.
  assert.deepEqual(kinds(sections[1].rows), ['s:d', 'm:checkout', 'travel:14', 's:e', 'm:leave']);
  assert.equal(sections[1].date.getDate(), 12);
});

test('idle under 10 minutes is hidden; travel 0 is hidden', () => {
  const plan = { days: [{ index: 0, stops: [stop('a', '10:00', '11:00'), stop('b', '11:09', '12:00', 0)] }], markers: [] };
  assert.deepEqual(kinds(buildTimeline(plan)[0].rows), ['s:a', 's:b']);
});

test('a plan without markers still works', () => {
  const plan = { days: [{ index: 0, stops: [stop('a', '10:00', '11:00')] }] };
  assert.deepEqual(kinds(buildTimeline(plan)[0].rows), ['s:a']);
  assert.deepEqual(buildTimeline({ days: [] }), []);
});

test('every marker kind has an icon', () => {
  for (const k of ['arrive', 'checkin', 'rest', 'rest_end', 'checkout', 'sleep', 'leave']) assert.ok(MARKER_ICONS[k], k);
  assert.equal(MARKER_ICONS.checkin, '🏨');
  assert.equal(MARKER_ICONS.sleep, '😴');
  assert.equal(MARKER_ICONS.arrive, '🚆');
});

test('a leaving day without stops still gets its own section for checkout and leave', () => {
  const plan = {
    days: [{ index: 0, stops: [stop('a', '10:30', '11:30'), stop('b', '19:00', '20:00', 10)] }],
    markers: [
      { ...marker('arrive', '09:30', 'Đến nơi'), day: 0 },
      { ...marker('sleep', '20:00', 'Về ngủ'), day: 0 },
      { ...marker('checkout', '12:00', 'Trả phòng', 12), day: 1 },
      { ...marker('leave', '15:00', 'Lên đường về', 12), day: 1 },
    ],
  };
  const sections = buildTimeline(plan);
  assert.deepEqual(sections.map((x) => x.index), [0, 1]);
  assert.deepEqual(kinds(sections[0].rows), ['m:arrive', 's:a', 'travel:10', 'idle:440', 's:b', 'm:sleep']);
  assert.deepEqual(kinds(sections[1].rows), ['m:checkout', 'm:leave']);
  assert.equal(sections[1].date.getDate(), 12);
});
