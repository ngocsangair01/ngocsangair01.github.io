// Ranked next places after finishing a stop (spec 7.5, v2): planned first, then `Hợp khung …` (places fitting
// the next slot), other places (pending Quán muốn đến right after the planned stop), and the same category under its own heading last.
import { el } from './dom.js';
import { fmtHours, warningBadge, placeEmoji } from './format.js';
import { isOpenAt } from '../domain/opening-hours.js';

function itemButton(item, onChoose) {
  const { place, group, travelMin, arriveAt, warnings, early } = item;
  const badges = [];
  if (item.mustVisit) badges.push(el('span', { class: 'badge must' }, '⭐ Muốn đến'));
  if (early) badges.push(el('span', { class: 'badge early' }, 'Hơi sớm, vừa ăn no'));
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
    el('span', { class: 'tile', 'aria-hidden': 'true' }, placeEmoji(place)),
    group === 'planned' ? el('span', { class: 'planned-mark' }, '★ (theo lịch trình)') : null,
    el('span', { class: 'next-name' }, place.name || place.category),
    el('span', { class: 'next-meta' }, `${place.diversityLabel || place.category} · 🛵 ${travelMin} phút · ${fmtHours(place.hours, arriveAt)}`),
    badges.length ? el('span', { class: 'badges' }, badges) : null,
  );
  button.addEventListener('click', () => onChoose(item));
  return button;
}

/** items = rankNextStops(...) output; onChoose(item) is called on tap. */
export function renderNextStops(root, { items, onChoose }) {
  const of = (...groups) => items.filter((i) => groups.includes(i.group));
  const button = (item) => itemButton(item, onChoose);
  const slot = of('slot_match');
  const same = of('same_category');
  root.append(el('h3', { class: 'section-title' }, 'Tiếp theo'));
  if (!items.length) root.append(el('p', { class: 'muted' }, 'Không còn quán nào khác'));
  root.append(...of('planned').map(button));
  const must = of('must_visit');
  if (must.length) root.append(el('h3', { class: 'section-title' }, '⭐ Quán muốn đến'), ...must.map(button));
  if (slot.length) root.append(el('h3', { class: 'section-title' }, `Hợp khung ${slot[0].slotLabel}`), ...slot.map(button));
  const others = of('other_open', 'other_closed');
  if (others.length && slot.length) root.append(el('h3', { class: 'section-title' }, 'Khác loại'));
  root.append(...others.map(button));
  if (same.length) {
    root.append(el('h3', { class: 'section-title' }, 'Cùng loại vừa dùng'), ...same.map(button));
  }
}
