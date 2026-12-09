// Screen [3] (spec 8): every stop of one plan with travel/idle rows and the apply button.
import { el } from './dom.js';
import { fmtTime, fmtHours, fmtMoney, warningBadge, mapHref, idleMinutes, restsDuring } from './format.js';
import { renderError } from './plans-view.js';

const MIN_IDLE_SHOWN = 10;
const REST_LABELS = { lunch: 'Nghỉ trưa', night: 'Nghỉ đêm' };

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

function stopRows(plan, byId, rest) {
  const rows = [];
  let prev = null;
  let prevDay = null;
  for (const day of plan.days) {
    rows.push(el('h3', { class: 'day-title' }, `Ngày ${day.index + 1}`));
    for (const stop of day.stops) {
      if (prev) {
        if (stop.travelMin > 0) rows.push(el('p', { class: 'between' }, `🚶 ${stop.travelMin} phút`));
        for (const key of restsDuring(prev, stop, rest)) rows.push(el('p', { class: 'between rest-row' }, REST_LABELS[key]));
        const idle = idleMinutes(prev, stop, rest);
        // Across trip days the gap is the night, not free time.
        if (prevDay === day.index && idle >= MIN_IDLE_SHOWN) rows.push(el('p', { class: 'between idle' }, `Rảnh ${idle} phút`));
      }
      const place = byId.get(stop.placeId) ?? { id: stop.placeId, name: stop.placeId, category: '', address: '', hours: null, note: '', mapUrl: null };
      rows.push(stopCard(stop, place));
      prev = stop;
      prevDay = day.index;
    }
  }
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

/** onApply(plan) performs the apply flow (button disabled meanwhile); rest = the setup's rest windows. */
export async function renderPlanDetail(root, { planId, loadPlans, trips, rest = {}, onApply, onRetry }) {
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
    ...stopRows(plan, byId, rest),
    el('div', { class: 'sticky-actions' }, apply),
  );
  fillLastCosts(root, trips);
}
