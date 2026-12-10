// Screen [2] (spec 8): one card per generated plan with its day-by-day category chain.
import { el } from './dom.js';
import { dayChains, planDaySummaries, warningCounts } from './format.js';
import { mustBadge } from './must-visit.js';

/**
 * One plan card. Default: a link to the plan detail. With onPick (itinerary editor "Gợi ý lại"), a card with a
 * "Chọn lịch trình này" button instead.
 */
export function planCard(plan, rank, placesById, { onPick = null } = {}) {
  const chains = dayChains(plan, placesById);
  const days = planDaySummaries(plan, placesById).map(({ day, emojis, count, travelMin }, i) =>
    el(
      'div',
      { class: `day-line day-c${(day - 1) % 4}` },
      el('p', { class: 'day-meta' }, el('strong', {}, `Ngày ${day}`), ` · ${count} điểm · 🛵 ${travelMin} phút`),
      el('p', { class: 'emojis', 'aria-hidden': 'true' }, emojis),
      el('p', { class: 'chain' }, chains[i].chain),
    ),
  );
  // 🟠 only for closing-time warnings; ⚪ for the rest (unknown hours, unverified, no location).
  const { orange, other } = warningCounts(plan);
  const warn = orange > 0
    ? el('span', { class: 'badge warn', 'aria-label': `${orange} cảnh báo giờ đóng cửa` }, `🟠 ${orange}`)
    : null;
  const info = other > 0
    ? el('span', { class: 'badge', 'aria-label': `${other} lưu ý khác` }, `⚪ ${other}`)
    : null;
  // ⭐ placed/chosen must-visit places (Quán muốn đến).
  const starText = mustBadge(plan);
  const star = starText
    ? el('span', { class: `badge must${plan.mustVisit.placed < plan.mustVisit.total ? ' short' : ''}`, 'aria-label': `Đã xếp ${plan.mustVisit.placed}/${plan.mustVisit.total} quán muốn đến` }, starText)
    : null;
  const head = el('div', { class: 'plan-head' }, el('h3', {}, `#${rank}`), star || warn || info ? el('span', { class: 'badges' }, star, warn, info) : null);
  if (onPick) {
    const pick = el('button', { type: 'button', class: 'pick-plan' }, 'Chọn lịch trình này');
    pick.addEventListener('click', () => onPick(plan));
    return el('div', { class: 'card plan-card' }, head, days, pick);
  }
  return el(
    'a',
    { class: 'card plan-card', href: `#/plan/${encodeURIComponent(plan.id)}` },
    head,
    days,
    el('p', { class: 'see-more', 'aria-hidden': 'true' }, 'Xem chi tiết ›'),
  );
}

export function renderError(root, message, onRetry) {
  root.append(
    el(
      'div',
      { class: 'card state' },
      el('p', { class: 'error' }, message),
      onRetry ? el('button', { type: 'button', class: 'primary', onclick: onRetry }, 'Thử lại') : null,
    ),
  );
}

/** loadPlans() -> Promise<{places, plans}>; onRetry re-runs the route. */
export async function renderPlans(root, { loadPlans, onRetry }) {
  const back = el('a', { class: 'back', href: '#/setup' }, '‹ Thiết lập');
  const loading = el('p', { class: 'muted' }, 'Đang tải…');
  root.append(back, el('h2', {}, 'Lịch trình gợi ý'), el('p', { class: 'lead' }, 'Chọn một lịch trình để xem chi tiết từng điểm.'), loading);

  let result;
  try {
    result = await loadPlans();
  } catch {
    loading.remove();
    renderError(root, 'Không tải được danh sách quán. Kiểm tra mạng rồi thử lại.', onRetry);
    return;
  }
  loading.remove();
  const { places, plans } = result;
  if (!plans.length) {
    root.append(el('div', { class: 'card state empty' }, el('p', { class: 'big', 'aria-hidden': 'true' }, '🌙'), el('p', {}, 'Không có quán nào mở trong khoảng này')));
    return;
  }
  const byId = new Map(places.map((p) => [p.id, p]));
  root.append(...plans.map((plan, i) => planCard(plan, i + 1, byId)));
}
