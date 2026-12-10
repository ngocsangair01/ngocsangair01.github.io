// Screen [3] (spec 8, v2): one plan as a timeline — stops with their slot, travel/idle rows, the plan's
// markers (arrival, hotel, sleep, leaving) as plain rows — and the apply button.
import { el } from './dom.js';
import { fmtTime, fmtHours, fmtMoney, warningBadge, mapHref, idleMinutes } from './format.js';
import { renderError } from './plans-view.js';

const MIN_IDLE_SHOWN = 10;

function stopCard(stop, place) {
  const badges = stop.warnings.map((code) => {
    const { icon, text } = warningBadge(code);
    return el('span', { class: `badge ${code}` }, `${icon} ${text}`);
  });
  return el(
    'article',
    { class: 'card stop' },
    el('div', { class: 'stop-head' },
      el('span', { class: 'time' }, `${fmtTime(stop.arriveAt)}–${fmtTime(stop.leaveAt)}`),
      stop.slotLabel ? el('span', { class: 'chip slot' }, stop.slotLabel) : null,
      el('span', { class: 'chip' }, place.category)),
    el('h3', {}, place.name || place.category),
    el('p', { class: 'muted' }, place.address),
    el('p', {}, `🕒 ${fmtHours(place.hours, stop.arriveAt)}`),
    badges.length ? el('div', { class: 'badges' }, badges) : null,
    place.note ? el('p', { class: 'note' }, `📝 ${place.note}`) : null,
    el('p', { class: 'last-cost muted', 'data-place-id': place.id, hidden: true }),
    el('a', { class: 'map-link', href: mapHref(place), target: '_blank', rel: 'noopener' }, 'Mở Google Maps'),
  );
}

const markerRow = (marker) => el('p', { class: `between marker ${marker.kind}` }, `${fmtTime(marker.at)} · ${marker.label}`);

function timelineRows(plan, byId) {
  const rows = [];
  const markers = [...(plan.markers ?? [])];
  const flush = (until) => {
    while (markers.length && markers[0].at <= until) rows.push(markerRow(markers.shift()));
  };
  let prev = null;
  let prevDay = null;
  for (const day of plan.days) {
    if (prev) flush(prev.leaveAt); // e.g. "Về ngủ" closes the previous day
    rows.push(el('h3', { class: 'day-title' }, `Ngày ${day.index + 1}`));
    for (const stop of day.stops) {
      const markersBefore = markers.length;
      flush(stop.arriveAt);
      if (prev) {
        if (stop.travelMin > 0) rows.push(el('p', { class: 'between' }, `🚶 ${stop.travelMin} phút`));
        const idle = idleMinutes(prev, stop);
        // Across trip days, or around a hotel rest, the gap is not free time.
        if (prevDay === day.index && markers.length === markersBefore && idle >= MIN_IDLE_SHOWN) rows.push(el('p', { class: 'between idle' }, `Rảnh ${idle} phút`));
      }
      const place = byId.get(stop.placeId) ?? { id: stop.placeId, name: stop.placeId, category: '', address: '', hours: null, note: '', mapUrl: null };
      rows.push(stopCard(stop, place));
      prev = stop;
      prevDay = day.index;
    }
  }
  flush(new Date(8.64e15));
  return rows;
}

// "lần trước: Xk" from trips.getActive().lastCostByPlace; best effort, the screen works without it.
async function fillLastCosts(root, trips) {
  let lastCostByPlace;
  try {
    ({ lastCostByPlace = {} } = await trips.getActive());
  } catch {
    return;
  }
  for (const node of root.querySelectorAll('.last-cost')) {
    const cost = lastCostByPlace[node.dataset.placeId];
    if (typeof cost !== 'number') continue;
    node.textContent = `lần trước: ${fmtMoney(cost)}`;
    node.hidden = false;
  }
}

/** onApply(plan) performs the apply flow (button disabled meanwhile). */
export async function renderPlanDetail(root, { planId, loadPlans, trips, onApply, onRetry }) {
  root.append(el('a', { class: 'back', href: '#/plans' }, '‹ Danh sách'));
  let result;
  try {
    result = await loadPlans();
  } catch {
    renderError(root, 'Không tải được danh sách quán. Kiểm tra mạng rồi thử lại.', onRetry);
    return;
  }
  const plan = result.plans.find((p) => p.id === planId);
  if (!plan) {
    root.append(el('div', { class: 'card state' }, el('p', {}, 'Không tìm thấy lịch trình này')));
    return;
  }
  const byId = new Map(result.places.map((p) => [p.id, p]));
  const apply = el('button', { type: 'button', class: 'primary' }, 'Áp dụng lịch trình');
  apply.addEventListener('click', async () => {
    apply.disabled = true;
    try {
      await onApply(plan);
    } finally {
      apply.disabled = false;
    }
  });
  root.append(
    el('h2', {}, `Lịch trình #${plan.id.replace('plan-', '')}`),
    ...timelineRows(plan, byId),
    el('div', { class: 'sticky-actions' }, apply),
  );
  fillLastCosts(root, trips);
}
