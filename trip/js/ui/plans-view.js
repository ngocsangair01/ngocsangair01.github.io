// Screen [2] (spec 8): one card per generated plan with its day-by-day category chain.
import { el } from './dom.js';
import { dayChains, warningCounts } from './format.js';

function planCard(plan, rank, placesById) {
  const days = dayChains(plan, placesById).map(({ day, chain, count }) =>
    el('div', { class: 'day-line' }, el('p', { class: 'chain' }, chain), el('p', { class: 'muted' }, `Ngày ${day}: ${count} điểm`)),
  );
  // 🟠 only for closing-time warnings; ⚪ for the rest (unknown hours, unverified, no location).
  const { orange, other } = warningCounts(plan);
  const warn = orange > 0
    ? el('span', { class: 'badge warn', 'aria-label': `${orange} cảnh báo giờ đóng cửa` }, `🟠 ${orange}`)
    : null;
  const info = other > 0
    ? el('span', { class: 'badge', 'aria-label': `${other} lưu ý khác` }, `⚪ ${other}`)
    : null;
  return el('a', { class: 'card plan-card', href: `#/plan/${encodeURIComponent(plan.id)}` }, el('div', { class: 'plan-head' }, el('h3', {}, `#${rank}`), warn || info ? el('span', { class: 'badges' }, warn, info) : null), days);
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
  root.append(back, el('h2', {}, 'Lịch trình gợi ý'), loading);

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
    root.append(el('div', { class: 'card state' }, el('p', {}, 'Không có quán nào mở trong khoảng này')));
    return;
  }
  const byId = new Map(places.map((p) => [p.id, p]));
  root.append(...plans.map((plan, i) => planCard(plan, i + 1, byId)));
}
