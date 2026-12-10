// Screen [4] (spec 7.5, 8): the current stop with Bắt đầu / Kết thúc, cost entry, then the ranked next places.
// Writes are queued in real mode, so the screen keeps a local copy of the trip and updates it optimistically
// until the next getActive.
import { el } from './dom.js';
import { fmtTime, fmtHours, fmtMoney, fmtUntilClose, mapHref, placeEmoji } from './format.js';
import { showToast } from './toast.js';
import { askCost } from './cost-dialog.js';
import { renderNextStops } from './next-stops-view.js';
import { renderError } from './plans-view.js';
import { currentStop, lastDoneStop, visitedIdsOf, usedKeysToday, restOf, lastMealAt, shiftTail, applyStart, applyComplete, applyReplace } from './trip-state.js';
import { ApiError } from '../data/apps-script-client.js';
import { isOpenAt, minutesUntilClose } from '../domain/opening-hours.js';
import { rankNextStops, sameCategoryPrompt, replanTail } from '../domain/next-stop.js';

const unknownPlace = (id) => ({ id, name: id, category: '', diversityKey: id, diversityLabel: id, address: '', mapUrl: null, lat: null, lng: null, hours: null, stayMinutes: 60, note: '', status: 'active' });

const validDate = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const plannedRange = (stop) => {
  const from = new Date(stop.plannedArrive);
  const to = new Date(stop.plannedLeave);
  return Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) ? null : `Dự kiến ${fmtTime(from)}–${fmtTime(to)}`;
};

/**
 * onActiveChange(isActive) keeps the bottom bar in sync; now() is injectable for checks.
 * ensureToken() resolves false when the user cancels the token dialog: the write is then skipped.
 */
export async function renderTrip(root, { trips, loadPlaces, onActiveChange = () => {}, now = () => new Date(), ensureToken = async () => true }) {
  const body = el('div', { class: 'trip' }, el('p', { class: 'muted' }, 'Đang tải…'));
  root.append(el('h2', {}, 'Chuyến đang đi'), body);
  let state = null;
  let places = [];
  let byId = new Map();
  let after = null; // {stop, at} of the stop just finished while the next-place list is shown
  let busy = false;

  const placeOf = (id) => byId.get(id) ?? unknownPlace(id);

  async function load() {
    try {
      [state, places] = await Promise.all([trips.getActive(), loadPlaces()]);
    } catch {
      body.replaceChildren();
      renderError(body, 'Không tải được chuyến đi.', load);
      return;
    }
    byId = new Map(places.map((p) => [p.id, p]));
    after = null;
    onActiveChange(Boolean(state.trip));
    draw();
  }

  // Runs one user action at a time; a stale trip (changed on another device) reloads from getActive.
  async function guarded(action) {
    if (busy) return;
    busy = true;
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'stale_trip') {
        showToast('Chuyến đi đã thay đổi trên máy khác, đang tải lại');
        await load();
      } else {
        showToast('Không lưu được, hãy thử lại');
      }
    } finally {
      busy = false;
    }
  }

  async function startStop(stop) {
    if (!(await ensureToken())) return;
    const at = now();
    await trips.startStop({ tripId: state.trip.tripId, seq: stop.seq, at });
    state = applyStart(state, stop.seq, at);
    draw();
  }

  async function finishStop(stop) {
    if (!(await ensureToken())) return;
    const answer = await askCost();
    if (!answer) return; // dismissed: the stop stays in progress
    const at = now();
    await trips.completeStop({ tripId: state.trip.tripId, seq: stop.seq, at, cost: answer.cost });
    state = applyComplete(state, stop.seq, at, answer.cost);
    after = { stop: state.stops.find((s) => s.seq === stop.seq), at };
    draw();
  }

  async function choose(item, last, at) {
    if (item.group === 'same_category' && !confirm(sameCategoryPrompt(placeOf(last.placeId)))) return;
    if (item.group !== 'planned') {
      if (!(await ensureToken())) return;
      const rest = restOf(state.trip);
      const stops = replanTail({
        places,
        visitedIds: visitedIdsOf(state.stops),
        usedKeysToday: usedKeysToday(state.stops, byId, rest, at),
        chosenPlaceId: item.place.id,
        now: at,
        endAt: new Date(state.trip.endAt),
        rest,
        lastMealAt: lastMealAt(state.stops, byId),
        tripStartAt: validDate(state.trip.startAt),
      });
      await trips.replaceRemainingStops({ tripId: state.trip.tripId, afterSeq: last.seq, stops });
      state = applyReplace(state, last.seq, stops);
    }
    after = null;
    draw();
  }

  async function endTrip() {
    if (!(await ensureToken())) return;
    await trips.finish(state.trip.tripId);
    onActiveChange(false);
    showToast('Đã kết thúc chuyến đi');
    location.hash = '#/setup';
  }

  function stopCard(stop) {
    const place = placeOf(stop.placeId);
    const t = now();
    const open = isOpenAt(place.hours, t);
    const left = minutesUntilClose(place.hours, t);
    const started = Boolean(stop.actualStartedAt);
    const lastCost = state.lastCostByPlace?.[place.id];
    const button = el('button', { type: 'button', class: 'primary', id: 'stop-action' }, started ? 'Kết thúc' : 'Bắt đầu');
    button.addEventListener('click', () => guarded(() => (started ? finishStop(stop) : startStop(stop))));
    return el(
      'article',
      { class: 'card stop current-stop' },
      el('div', { class: 'hero' },
        el('span', { class: 'tile', 'aria-hidden': 'true' }, placeEmoji(place)),
        el('div', {},
          el('p', { class: 'stop-label' }, started ? 'Đang ở' : 'Điểm tiếp theo'),
          el('h3', {}, place.name || place.category))),
      el('div', { class: 'details' },
        place.address ? el('p', { class: 'info' }, `📍 ${place.address}`) : null,
        el('p', { class: 'info hours' }, `🕒 ${fmtHours(place.hours, t)}`, open === false
          ? [' · ', el('span', { class: 'closed' }, 'Đã đóng cửa')]
          : left !== null ? ` · ${fmtUntilClose(left)}` : null),
        plannedRange(stop) ? el('p', { class: 'info time' }, `⏱️ ${plannedRange(stop)}`) : null,
        typeof lastCost === 'number' ? el('p', { class: 'info last-cost' }, `💸 lần trước: ${fmtMoney(lastCost)}`) : null,
        place.note ? el('details', { class: 'note' }, el('summary', {}, `📝 ${place.note}`)) : null,
        el('a', { class: 'map-link', href: mapHref(place), target: '_blank', rel: 'noopener' }, el('span', { 'aria-hidden': 'true' }, '🗺️'), 'Mở bản đồ')),
      el('div', { class: 'stop-actions' }, button),
    );
  }

  /** Always-available way to close the trip early so it leaves "Chuyến đang đi". */
  function endTripLink() {
    const button = el('button', { type: 'button', class: 'danger-ghost', id: 'end-trip-early' }, 'Kết thúc chuyến đi');
    button.addEventListener('click', () => {
      if (!window.confirm('Kết thúc chuyến đi này? Các điểm chưa đi sẽ được bỏ qua và chuyến không còn hiện ở "Chuyến đang đi".')) return;
      guarded(endTrip);
    });
    return el('div', { class: 'end-trip' }, button);
  }

  function finishTripButton() {
    const button = el('button', { type: 'button', class: 'primary', id: 'finish-trip' }, 'Kết thúc chuyến đi');
    button.addEventListener('click', () => guarded(endTrip));
    return el('div', { class: 'card state' }, el('p', {}, '🎉 Đã đi hết các điểm trong lịch trình. Chọn thêm quán bên dưới hoặc kết thúc.'), button);
  }

  function draw() {
    body.replaceChildren();
    if (!state.trip) {
      body.append(el('div', { class: 'card state empty' }, el('p', { class: 'big', 'aria-hidden': 'true' }, '🧳'), el('p', {}, 'Chưa có chuyến nào'), el('a', { class: 'map-link', href: '#/setup' }, 'Lập lịch trình')));
      return;
    }
    const current = currentStop(state.stops);
    if (current && !after) {
      // Planned times follow the actual Bắt đầu / Kết thúc times (spec 7.5); display only.
      const shown = shiftTail(state.stops, byId, restOf(state.trip), state.trip).find((s) => s.seq === current.seq);
      body.append(stopCard(shown), endTripLink());
      return;
    }
    const last = after?.stop ?? lastDoneStop(state.stops);
    if (!current) body.append(finishTripButton());
    if (!last) return; // a trip without any stop: only the finish button
    const at = after?.at ?? now();
    const lastPlace = placeOf(last.placeId);
    body.append(el('p', { class: 'just-done' }, el('span', { 'aria-hidden': 'true' }, '✅'), `Vừa xong: ${lastPlace.name || lastPlace.category}`));
    const items = rankNextStops({
      places,
      lastPlace,
      now: at,
      plannedNextId: current?.placeId ?? null,
      visitedIds: visitedIdsOf(state.stops),
      rest: restOf(state.trip),
      tripStartAt: validDate(state.trip.startAt),
      endAt: validDate(state.trip.endAt),
      lastMealAt: lastMealAt(state.stops, byId),
    });
    renderNextStops(body, { items, onChoose: (item) => guarded(() => choose(item, last, at)) });
    if (current) body.append(endTripLink());
  }

  await load();
}
