// Screen [3] (spec 8, v2): one plan as a timeline — stops with their slot, travel/idle rows, the plan's
// markers (arrival, rest breaks, checkout, leaving) as plain rows — with "Lưu lịch trình" (saved itineraries,
// spec 2026-12-11) and "Bắt đầu đi ngay". The timeline part is reused by the saved-itinerary screen.
import { el } from './dom.js';
import { fmtTime, fmtHours, fmtMoney, fmtDayDate, warningBadge, mapHref, placeEmoji } from './format.js';
import { buildTimeline, MARKER_ICONS } from './timeline.js';
import { renderError } from './plans-view.js';

const dayClass = (index) => `day-c${index % 4}`;
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function stopCard(stop, place) {
  const badges = stop.warnings.map((code) => {
    const { icon, text } = warningBadge(code);
    return el('span', { class: `badge ${code}` }, `${icon} ${text}`);
  });
  if (stop.mustVisit) badges.unshift(el('span', { class: 'badge must' }, '⭐ Muốn đến'));
  return el(
    'article',
    { class: 'card stop' },
    el('div', { class: 'stop-head' },
      el('span', { class: 'tile', 'aria-hidden': 'true' }, placeEmoji(place, stop.kind)),
      stop.slotLabel ? el('span', { class: 'chip slot' }, stop.slotLabel) : null,
      place.category ? el('span', { class: 'cat' }, place.category) : null),
    el('h3', {}, place.name || place.category),
    place.address ? el('p', { class: 'info' }, `📍 ${place.address}`) : null,
    el('p', { class: 'info hours' }, `🕒 ${fmtHours(place.hours, stop.arriveAt)}`),
    badges.length ? el('div', { class: 'badges' }, badges) : null,
    // Long notes show two lines; tapping the summary opens the rest.
    place.note ? el('details', { class: 'note' }, el('summary', {}, `📝 ${place.note}`)) : null,
    el('p', { class: 'last-cost muted', 'data-place-id': place.id, hidden: true }),
    el('a', { class: 'map-link', href: mapHref(place), target: '_blank', rel: 'noopener' }, el('span', { 'aria-hidden': 'true' }, '🗺️'), 'Mở bản đồ'),
  );
}

// Quán muốn đến that could not be placed in this plan, with the reason.
function unplacedBox(unplaced, byId) {
  return el('div', { class: 'card unplaced', role: 'note' },
    el('p', { class: 'unplaced-title' }, el('span', { 'aria-hidden': 'true' }, '⚠️'), `Chưa xếp được ${unplaced.length} quán muốn đến`),
    el('ul', {}, unplaced.map(({ placeId, reason }) => {
      const place = byId.get(placeId);
      return el('li', {}, el('strong', {}, place?.name || place?.category || placeId), ` — ${reason}`);
    })));
}

const unknownPlace = (id) => ({ id, name: id, category: '', address: '', hours: null, note: '', mapUrl: null });

function timelineRow(row, byId) {
  if (row.type === 'stop') {
    const { stop } = row;
    return el('li', { class: 'tl-row tl-stop' },
      el('div', { class: 'tl-time time' }, fmtTime(stop.arriveAt), el('small', {}, fmtTime(stop.leaveAt))),
      el('div', { class: 'tl-dot', 'aria-hidden': 'true' }),
      el('div', { class: 'tl-body' }, stopCard(stop, byId.get(stop.placeId) ?? unknownPlace(stop.placeId))));
  }
  if (row.type === 'marker') {
    const { marker } = row;
    return el('li', { class: 'tl-row tl-marker' },
      el('div', { class: 'tl-time' }, fmtTime(marker.at)),
      el('div', { class: 'tl-dot', 'aria-hidden': 'true' }, el('span', { class: 'marker-icon' }, MARKER_ICONS[marker.kind] ?? '📍')),
      el('div', { class: 'tl-body' }, el('p', { class: `between marker ${marker.kind}` }, marker.label)));
  }
  const text = row.type === 'travel' ? `🛵 ${row.min} phút` : el('span', {}, `☕ Rảnh ${row.min} phút`);
  return el('li', { class: `tl-row tl-${row.type}` },
    el('div', { class: 'tl-time' }),
    el('div', { class: 'tl-dot', 'aria-hidden': 'true' }),
    el('div', { class: 'tl-body' }, el('p', { class: `between ${row.type}` }, text)));
}

function daySection(section, byId) {
  const date = section.date ? el('span', { class: 'day-date' }, fmtDayDate(section.date)) : null;
  return el('section', { class: `day-section ${dayClass(section.index)}`, 'data-day': section.index, 'aria-label': `Ngày ${section.index + 1}` },
    el('h3', { class: 'day-title' }, `Ngày ${section.index + 1}`, date),
    el('ol', { class: 'timeline' }, section.rows.map((row) => timelineRow(row, byId))));
}

// Sticky chips that scroll to each day; the chip of the day in view is marked aria-current.
function dayChips(sections, nodes) {
  const chips = sections.map((section, i) => {
    const label = section.date ? `Ngày ${section.index + 1} · ${fmtDayDate(section.date)}` : `Ngày ${section.index + 1}`;
    return el('button', {
      type: 'button',
      class: dayClass(section.index),
      onclick: () => nodes[i].scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }),
    }, label);
  });
  const mark = (i) => chips.forEach((chip, j) => chip.setAttribute('aria-current', String(i === j)));
  mark(0);
  if (globalThis.IntersectionObserver) {
    const visible = new Set(); // entries only report changes, so remember which days are in the band
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) visible[e.isIntersecting ? 'add' : 'delete'](nodes.indexOf(e.target));
      if (visible.size) mark(Math.min(...visible));
    }, { rootMargin: '-72px 0px -60% 0px' });
    nodes.forEach((node) => observer.observe(node));
  }
  return el('nav', { class: 'day-chips', 'aria-label': 'Chọn ngày' }, chips);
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

/** Day chips (when several days) and day sections of a plan-like {days, markers}, for appending. */
export function timelineNodes(plan, byId) {
  const sections = buildTimeline(plan);
  const nodes = sections.map((section) => daySection(section, byId));
  return [...(sections.length > 1 ? [dayChips(sections, nodes)] : []), ...nodes]; // native append would print a null
}

/** A button running an async action, disabled meanwhile. */
export function actionButton(label, className, action) {
  const button = el('button', { type: 'button', class: className }, label);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

/** onSave(plan) saves it as an itinerary; onApply(plan) starts it at once (buttons disabled meanwhile). */
export async function renderPlanDetail(root, { planId, loadPlans, trips, onApply, onSave, onRetry }) {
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
    root.append(el('div', { class: 'card state empty' }, el('p', { class: 'big', 'aria-hidden': 'true' }, '🧭'), el('p', {}, 'Không tìm thấy lịch trình này')));
    return;
  }
  const byId = new Map(result.places.map((p) => [p.id, p]));
  const save = actionButton('Lưu lịch trình', 'primary', () => onSave(plan));
  const apply = actionButton('Bắt đầu đi ngay', 'secondary', () => onApply(plan));
  root.append(
    el('h2', {}, `Lịch trình #${plan.id.replace('plan-', '')}`),
    ...(plan.unplaced?.length ? [unplacedBox(plan.unplaced, byId)] : []),
    ...timelineNodes(plan, byId),
    el('div', { class: 'sticky-actions two' }, save, apply),
  );
  fillLastCosts(root, trips);
}
