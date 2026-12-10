// Quán muốn đến (spec update 2026-12-10 (2)): the setup block that picks must-visit places from the sheet list
// (search without diacritics, category chips, tick rows), plus small helpers for the plan screens.
import { el } from './dom.js';
import { fmtHours, placeEmoji } from './format.js';

/** Text for search: lowercase, no diacritics (đ -> d), single spaces. */
export const foldText = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Places that can be picked: every one but closed_permanently. */
export const pickablePlaces = (places) => places.filter((p) => p.status !== 'closed_permanently');

/** Unique non-empty categories in list order (the chips after `Tất cả`). */
export const categoriesOf = (places) => [...new Set(places.map((p) => p.category).filter(Boolean))];

/** Places matching the query (dish, address, category; diacritics-insensitive) and the category chip (null = all). */
export function filterPlaces(places, { query = '', category = null } = {}) {
  const q = foldText(query);
  return places.filter(
    (p) => (!category || p.category === category) && (!q || foldText(`${p.name} ${p.address} ${p.category}`).includes(q)),
  );
}

/** Saved ids still in the pickable list, without duplicates, in order (stale ids are dropped silently). */
export function knownIds(ids, places) {
  const known = new Set(pickablePlaces(places).map((p) => p.id));
  return [...new Set(Array.isArray(ids) ? ids : [])].filter((id) => known.has(id));
}

/** '⭐ placed/total' for a plan card, or null when the plan has no must-visit places. */
export const mustBadge = (plan) => (plan?.mustVisit?.total ? `⭐ ${plan.mustVisit.placed}/${plan.mustVisit.total}` : null);

const countText = (n) => (n ? `Đã chọn ${n}` : 'Chưa chọn');

/**
 * The collapsed `⭐ Quán muốn đến` block (a load error keeps it, with the saved count and `Bỏ chọn tất cả`). loadPlaces() -> Promise<Place[]> (cache-first, as the plan screen);
 * getIds() / onChange(ids) read and store the selection; hoursAt is the date used for the compact hours.
 */
export function mustVisitBlock({ loadPlaces, getIds, onChange, hoursAt = () => new Date() }) {
  const count = el('span', { class: 'must-count' }, countText(getIds().length));
  const body = el('div', { class: 'must-body' }, el('p', { class: 'muted' }, 'Đang tải danh sách quán…'));
  const block = el('details', { class: 'rest-schedule must-visit' },
    el('summary', {}, el('span', { 'aria-hidden': 'true' }, '⭐'), 'Quán muốn đến', count), body);

  let places = [];
  let query = '';
  let category = null;
  const list = el('div', { class: 'must-list', role: 'group', 'aria-label': 'Danh sách quán' });
  const chips = el('div', { class: 'must-chips', role: 'group', 'aria-label': 'Lọc danh mục' });
  const clear = el('button', { type: 'button', class: 'must-clear' }, 'Bỏ chọn tất cả');

  const setIds = (ids) => {
    onChange(ids);
    count.textContent = countText(ids.length);
    clear.hidden = ids.length === 0;
  };

  const row = (place, chosen) =>
    el('label', { class: `must-row${chosen ? ' chosen' : ''}` },
      el('input', { type: 'checkbox', value: place.id, checked: chosen }),
      el('span', { class: 'tile', 'aria-hidden': 'true' }, placeEmoji(place)),
      el('span', { class: 'must-text' },
        el('span', { class: 'must-name' }, place.name || place.category),
        place.address ? el('span', { class: 'must-meta' }, place.address) : null,
        el('span', { class: 'must-meta' }, `🕒 ${fmtHours(place.hours, hoursAt())}`)));

  const drawList = () => {
    const chosen = new Set(getIds());
    const shown = filterPlaces(places, { query, category });
    list.replaceChildren(...(shown.length ? shown.map((p) => row(p, chosen.has(p.id))) : [el('p', { class: 'muted' }, 'Không có quán phù hợp')]));
  };
  const drawChips = () => {
    const chip = (label, value) =>
      el('button', { type: 'button', class: 'must-chip', 'aria-pressed': String(category === value), 'data-category': value ?? '' }, label);
    chips.replaceChildren(chip('Tất cả', null), ...categoriesOf(places).map((c) => chip(c, c)));
  };

  const search = el('input', { type: 'search', class: 'must-search', placeholder: 'Tìm món, địa chỉ, danh mục…', 'aria-label': 'Tìm quán', autocomplete: 'off' });
  search.addEventListener('input', (event) => {
    event.stopPropagation(); // not a setup field
    query = search.value;
    drawList();
  });
  chips.addEventListener('click', (event) => {
    const button = event.target.closest('.must-chip');
    if (!button) return;
    category = button.dataset.category || null;
    drawChips();
    drawList();
  });
  list.addEventListener('change', (event) => {
    event.stopPropagation();
    const box = event.target;
    if (box.type !== 'checkbox') return;
    const ids = getIds().filter((id) => id !== box.value);
    setIds(box.checked ? [...ids, box.value] : ids);
    box.closest('.must-row').classList.toggle('chosen', box.checked);
  });
  list.addEventListener('input', (event) => event.stopPropagation());
  clear.addEventListener('click', () => {
    setIds([]);
    if (places.length) drawList();
  });

  loadPlaces().then(
    (loaded) => {
      places = pickablePlaces(loaded);
      const ids = knownIds(getIds(), places);
      if (ids.length !== getIds().length) onChange(ids); // stale ids are dropped silently
      count.textContent = countText(ids.length);
      clear.hidden = ids.length === 0;
      drawChips();
      drawList();
      body.replaceChildren(search, chips, clear, list);
    },
    // The list failed: keep the header with the saved count and let the user clear the selection.
    () => {
      clear.hidden = getIds().length === 0;
      body.replaceChildren(el('p', { class: 'muted must-error' }, 'Không tải được danh sách quán để chọn.'), clear);
    },
  );
  return [block];
}

/**
 * Single-pick place list (itinerary editor "+ Thêm điểm"): the same search and category chips as the ⭐
 * block; each row is a button calling onPick(place). places: already-loaded Place[].
 */
export function placePicker({ places, onPick, hoursAt = () => new Date() }) {
  const pickable = pickablePlaces(places);
  let query = '';
  let category = null;
  const list = el('div', { class: 'must-list', role: 'group', 'aria-label': 'Chọn quán' });
  const chips = el('div', { class: 'must-chips', role: 'group', 'aria-label': 'Lọc danh mục' });
  const drawList = () => {
    const shown = filterPlaces(pickable, { query, category });
    list.replaceChildren(...(shown.length
      ? shown.map((place) => {
        const row = el('button', { type: 'button', class: 'must-row pick-row', 'data-place-id': place.id },
          el('span', { class: 'tile', 'aria-hidden': 'true' }, placeEmoji(place)),
          el('span', { class: 'must-text' },
            el('span', { class: 'must-name' }, place.name || place.category),
            place.address ? el('span', { class: 'must-meta' }, place.address) : null,
            el('span', { class: 'must-meta' }, `🕒 ${fmtHours(place.hours, hoursAt())}`)));
        row.addEventListener('click', () => onPick(place));
        return row;
      })
      : [el('p', { class: 'muted' }, 'Không có quán phù hợp')]));
  };
  const drawChips = () => {
    const chip = (label, value) => {
      const b = el('button', { type: 'button', class: 'must-chip', 'aria-pressed': String(category === value) }, label);
      b.addEventListener('click', () => {
        category = value;
        drawChips();
        drawList();
      });
      return b;
    };
    chips.replaceChildren(chip('Tất cả', null), ...categoriesOf(pickable).map((c) => chip(c, c)));
  };
  const search = el('input', { type: 'search', class: 'must-search', placeholder: 'Tìm món, địa chỉ, danh mục…', 'aria-label': 'Tìm quán để thêm', autocomplete: 'off' });
  search.addEventListener('input', () => {
    query = search.value;
    drawList();
  });
  drawChips();
  drawList();
  return el('div', { class: 'place-picker' }, search, chips, list);
}
