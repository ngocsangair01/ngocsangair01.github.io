// Saved itineraries (spec 2026-12-11): #/itineraries (list), #/itinerary/:id (timeline) and
// #/itinerary/:id/edit (planned only: name, setup + "Gợi ý lại", stops by day with ↑ ↓ / time / Xoá / + Thêm).
// Writes go through the callbacks from app.js (token, confirmations, errors); sheet text only via el().
import { el } from './dom.js';
import { fmtTime, fmtDayDate, placeEmoji } from './format.js';
import { statusLabel, cardActions, tripDateRange, tripAsPlan, editSaveState } from './itineraries.js';
import { timelineNodes, actionButton } from './plan-detail-view.js';
import { planCard, renderError } from './plans-view.js';
import { setupForm, setupFromTrip, toPlanInput } from './setup-view.js';
import { placePicker } from './must-visit.js';
import { createEditor, EDIT_WARNINGS } from '../domain/itinerary-editor.js';
import { generatePlans } from '../domain/planner.js';
import { mulberry32 } from '../domain/rng.js';

const LOAD_ERROR = 'Không tải được lịch trình. Kiểm tra mạng rồi thử lại.';
const hrefOf = (tripId, edit = false) => `#/itinerary/${encodeURIComponent(tripId)}${edit ? '/edit' : ''}`;
const statusChip = (status) => el('span', { class: `chip status ${status}` }, statusLabel(status));

const placesOrEmpty = async (loadPlaces) => {
  try {
    return await loadPlaces();
  } catch {
    return [];
  }
};

/** Buttons of one itinerary ({tripId, name, status}); actions: {onStart(item), onDelete(item)}. */
function actionRow(item, { onStart, onDelete }, { withView = true } = {}) {
  const buttons = [];
  for (const action of cardActions(item.status)) {
    if (action === 'view' && withView) buttons.push(el('a', { class: 'button-link', href: hrefOf(item.tripId) }, 'Xem'));
    if (action === 'edit') buttons.push(el('a', { class: 'button-link', href: hrefOf(item.tripId, true) }, 'Sửa'));
    if (action === 'start') buttons.push(actionButton('Bắt đầu', 'primary small', () => onStart(item)));
    if (action === 'delete') buttons.push(actionButton('Xoá', 'danger-ghost small', () => onDelete(item)));
  }
  if (item.status === 'active') buttons.push(el('a', { class: 'button-link', href: '#/trip' }, 'Chuyến đang đi'));
  return el('div', { class: 'itin-actions' }, buttons);
}

/** #/itineraries */
export async function renderItineraries(root, { trips, onStart, onDelete, onRetry }) {
  const loading = el('p', { class: 'muted' }, 'Đang tải…');
  const create = el('a', { class: 'button-link primary', href: '#/setup' }, '+ Tạo lịch trình');
  root.append(el('h2', {}, 'Lịch trình đã lưu'), create, loading);
  let items;
  try {
    items = await trips.list();
  } catch {
    loading.remove();
    renderError(root, LOAD_ERROR, onRetry);
    return;
  }
  loading.remove();
  if (!items.length) {
    root.append(el('div', { class: 'card state empty' },
      el('p', { class: 'big', 'aria-hidden': 'true' }, '🗂️'),
      el('p', {}, 'Chưa có lịch trình nào'),
      el('a', { class: 'button-link primary', href: '#/setup' }, 'Tạo lịch trình')));
    return;
  }
  root.append(...items.map((item) =>
    el('article', { class: 'card itin-card', 'data-trip-id': item.tripId, 'data-status': item.status },
      el('div', { class: 'itin-head' }, el('h3', {}, item.name), statusChip(item.status)),
      el('p', { class: 'muted itin-meta' }, tripDateRange(item), ` · ${item.stopCount} điểm`),
      actionRow(item, { onStart, onDelete }))));
}

/** #/itinerary/:id */
export async function renderItinerary(root, { tripId, trips, loadPlaces, onStart, onDelete, onRetry }) {
  root.append(el('a', { class: 'back', href: '#/itineraries' }, '‹ Lịch trình'));
  let data;
  try {
    data = await trips.get(tripId);
  } catch (err) {
    renderError(root, err?.code === 'not_found' ? 'Không tìm thấy lịch trình này' : LOAD_ERROR, err?.code === 'not_found' ? null : onRetry);
    return;
  }
  const places = await placesOrEmpty(loadPlaces);
  const byId = new Map(places.map((p) => [p.id, p]));
  const { trip, stops } = data;
  const item = { tripId, name: trip.name, status: trip.status };
  root.append(
    el('div', { class: 'itin-head' }, el('h2', {}, trip.name), statusChip(trip.status)),
    el('p', { class: 'muted itin-meta' }, tripDateRange(trip), ` · ${stops.length} điểm`),
    actionRow(item, { onStart, onDelete }, { withView: false }),
    ...timelineNodes(tripAsPlan(trip, stops, byId), byId),
  );
}

function stopEditor(stop, editor, redraw) {
  const time = el('input', { type: 'time', value: fmtTime(stop.arriveAt), class: stop.anchored ? 'anchored' : '', 'aria-label': `Giờ đến ${stop.place?.name ?? stop.placeId}` });
  time.addEventListener('change', () => {
    editor.setArrive(stop.key, time.value);
    redraw();
  });
  const button = (label, aria, fn, cls = '') => {
    const b = el('button', { type: 'button', class: `icon-button ${cls}`, 'aria-label': aria }, label);
    b.addEventListener('click', () => {
      fn(stop.key);
      redraw();
    });
    return b;
  };
  const place = stop.place ?? { name: stop.placeId, category: '' };
  const badges = stop.warnings.map((code) => el('span', { class: 'badge warn' }, `⚠️ ${EDIT_WARNINGS[code]}`));
  return el('article', { class: 'card edit-stop', 'data-key': stop.key, 'data-place-id': stop.placeId },
    el('div', { class: 'edit-stop-head' },
      el('span', { class: 'tile', 'aria-hidden': 'true' }, placeEmoji(place)),
      el('div', { class: 'edit-stop-name' }, el('h3', {}, place.name || place.category), place.category ? el('span', { class: 'cat' }, place.category) : null)),
    el('div', { class: 'edit-stop-time' },
      el('label', {}, 'Giờ đến', time),
      el('span', { class: 'muted leave' }, `→ ${fmtTime(stop.leaveAt)}${stop.anchored ? ' · đã cố định' : ''}`)),
    badges.length ? el('div', { class: 'badges' }, badges) : null,
    el('div', { class: 'edit-stop-actions' },
      button('↑', 'Lên trước', editor.moveUp),
      button('↓', 'Xuống sau', editor.moveDown),
      button('Xoá', 'Xoá điểm', editor.remove, 'danger-ghost')));
}

/**
 * #/itinerary/:id/edit (planned only). onSave({tripId, ...input}) saves (resolves true when saved);
 * setLeaveGuard({dirty}) lets app.js ask before leaving with unsaved changes.
 */
export async function renderItineraryEdit(root, { tripId, trips, loadPlaces, onSave, setLeaveGuard, onRetry }) {
  root.append(el('a', { class: 'back', href: hrefOf(tripId) }, '‹ Lịch trình'));
  let data;
  let places;
  try {
    [data, places] = await Promise.all([trips.get(tripId), loadPlaces()]);
  } catch (err) {
    renderError(root, err?.code === 'not_found' ? 'Không tìm thấy lịch trình này' : LOAD_ERROR, err?.code === 'not_found' ? null : onRetry);
    return;
  }
  const { trip, stops } = data;
  if (trip.status !== 'planned') {
    root.append(el('div', { class: 'card state' }, el('p', {}, 'Chỉ sửa được lịch trình đã lưu (chưa đi).'), el('a', { class: 'button-link', href: hrefOf(tripId) }, 'Xem lịch trình')));
    return;
  }
  let setup = setupFromTrip(trip);
  const editor = createEditor({
    places,
    name: trip.name,
    ...toPlanInput(setup),
    stops: stops.map((s) => ({ placeId: s.placeId, arriveAt: new Date(s.plannedArrive), leaveAt: new Date(s.plannedLeave) })),
  });
  setLeaveGuard({ dirty: () => editor.isDirty() });

  const name = el('input', { type: 'text', name: 'name', value: trip.name, maxlength: 80, autocomplete: 'off' });
  name.addEventListener('input', () => editor.setName(name.value));

  const stopsBox = el('div', { class: 'edit-days' });
  const regenBox = el('div', { class: 'regen' });
  const redraw = () => {
    const { days } = editor.view();
    stopsBox.replaceChildren(...days.map((day) => {
      const pickerBox = el('div', { class: 'picker-box', hidden: true });
      const add = el('button', { type: 'button', class: 'add-stop' }, '+ Thêm điểm');
      add.addEventListener('click', () => {
        if (!pickerBox.hidden) {
          pickerBox.hidden = true;
          return;
        }
        pickerBox.replaceChildren(placePicker({
          places,
          hoursAt: () => day.date,
          onPick: (place) => {
            editor.add(day.index, place.id);
            redraw();
          },
        }));
        pickerBox.hidden = false;
      });
      return el('section', { class: `edit-day day-c${day.index % 4}`, 'data-day': day.index },
        el('h3', { class: 'day-title' }, `Ngày ${day.index + 1}`, el('span', { class: 'day-date' }, fmtDayDate(day.date))),
        ...(day.stops.length ? day.stops.map((stop) => stopEditor(stop, editor, redraw)) : [el('p', { class: 'muted' }, 'Chưa có điểm nào')]),
        add,
        pickerBox);
    }));
  };

  const form = setupForm({
    initial: setup,
    submitLabel: 'Gợi ý lại',
    liveErrors: true,
    loadPlaces: async () => places,
    onChange: (next) => {
      setup = next;
      const { canSave } = editSaveState(setup);
      save.disabled = !canSave;
      saveHint.hidden = canSave;
      if (canSave) {
        editor.setTrip(toPlanInput(setup));
        redraw();
      }
    },
    onSubmit: (next) => {
      const input = toPlanInput(next);
      const plans = generatePlans({ places, ...input, mustVisitIds: input.rest.mustVisit ?? [], rng: mulberry32(next.seed) });
      const byId = new Map(places.map((p) => [p.id, p]));
      const pick = (plan) => {
        if (!confirm('Thay toàn bộ điểm bằng lịch trình này? Các chỉnh sửa tay sẽ mất.')) return;
        editor.replaceStops(plan.days.flatMap((d) => d.stops));
        regenBox.replaceChildren();
        redraw();
        stopsBox.scrollIntoView({ block: 'start' });
      };
      regenBox.replaceChildren(
        el('h3', { class: 'section-title' }, 'Chọn một gợi ý'),
        ...(plans.length ? plans.map((plan, i) => planCard(plan, i + 1, byId, { onPick: pick })) : [el('p', { class: 'muted' }, 'Không có quán nào mở trong khoảng này')]),
      );
      regenBox.scrollIntoView({ block: 'start' });
    },
  });

  const saveHint = el('p', { class: 'error', role: 'status', hidden: true }, 'Sửa “Thiết lập chuyến” cho hợp lệ để lưu.');
  const save = actionButton('Lưu', 'primary', async () => {
    if (await onSave({ tripId, ...editor.toSaveInput() })) {
      editor.markSaved();
      location.hash = hrefOf(tripId);
    }
  });
  const cancel = el('button', { type: 'button', class: 'secondary' }, 'Huỷ');
  cancel.addEventListener('click', () => {
    if (editor.isDirty() && !confirm('Bỏ các thay đổi chưa lưu?')) return;
    editor.markSaved();
    location.hash = hrefOf(tripId);
  });

  redraw();
  root.append(
    el('h2', {}, 'Sửa lịch trình'),
    el('label', { class: 'name-field' }, 'Tên', name),
    el('details', { class: 'edit-setup' }, el('summary', {}, el('span', { 'aria-hidden': 'true' }, '⚙️'), 'Thiết lập chuyến'), form, regenBox),
    stopsBox,
    saveHint,
    el('div', { class: 'sticky-actions two' }, save, cancel),
  );
}
