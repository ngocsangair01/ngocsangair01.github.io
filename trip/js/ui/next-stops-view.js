// Ranked next places after finishing a stop (spec 7.5): planned first, same category under its own heading last.
import { el } from './dom.js';
import { fmtHours, warningBadge } from './format.js';
import { isOpenAt } from '../domain/opening-hours.js';

function itemButton(item, onChoose) {
  const { place, group, travelMin, arriveAt, warnings } = item;
  const badges = [];
  // The planned stop is pinned even when it is closed on arrival, so it needs the badge too.
  const closedOnArrival = group === 'other_closed' || (group === 'planned' && isOpenAt(place.hours, arriveAt) === false);
  if (closedOnArrival) badges.push(el('span', { class: 'badge closed' }, 'Đóng cửa lúc đến'));
  for (const code of warnings) {
    const { icon, text } = warningBadge(code);
    badges.push(el('span', { class: `badge ${code}` }, `${icon} ${text}`));
  }
  const button = el(
    'button',
    { type: 'button', class: `card next-item ${group}`, 'data-place-id': place.id, 'data-group': group },
    group === 'planned' ? el('span', { class: 'planned-mark' }, '★ (theo lịch trình)') : null,
    el('span', { class: 'next-name' }, place.name || place.category),
    el('span', { class: 'next-meta' }, `${place.diversityLabel || place.category} · 🚶 ${travelMin} phút · ${fmtHours(place.hours, arriveAt)}`),
    badges.length ? el('span', { class: 'badges' }, badges) : null,
  );
  button.addEventListener('click', () => onChoose(item));
  return button;
}

/** items = rankNextStops(...) output; onChoose(item) is called on tap. */
export function renderNextStops(root, { items, onChoose }) {
  const others = items.filter((i) => i.group !== 'same_category');
  const same = items.filter((i) => i.group === 'same_category');
  root.append(el('h3', { class: 'day-title' }, 'Tiếp theo'));
  if (!items.length) root.append(el('p', { class: 'muted' }, 'Không còn quán nào khác'));
  root.append(...others.map((item) => itemButton(item, onChoose)));
  if (same.length) {
    root.append(el('h3', { class: 'day-title' }, 'Cùng loại vừa dùng'), ...same.map((item) => itemButton(item, onChoose)));
  }
}
