// Entry point: builds the app context and routes #/setup, #/plans, #/plan/:id, #/trip and the saved itineraries
// (#/itineraries, #/itinerary/:id, #/itinerary/:id/edit).
import { createAppContext } from './app-context.js';
import { generatePlans } from './domain/planner.js';
import { mulberry32 } from './domain/rng.js';
import { ApiError } from './data/apps-script-client.js';
import { getToken, setToken, ensureToken } from './data/token.js';
import { el } from './ui/dom.js';
import { showToast } from './ui/toast.js';
import { mountThemeToggle } from './ui/theme.js';
import { askToken } from './ui/token-dialog.js';
import { renderSetup, loadSetup, toPlanInput } from './ui/setup-view.js';
import { renderPlans, renderError } from './ui/plans-view.js';
import { renderPlanDetail } from './ui/plan-detail-view.js';
import { renderTrip } from './ui/trip-view.js';
import { renderItineraries, renderItinerary, renderItineraryEdit } from './ui/itineraries-view.js';
import { savePlanAsItinerary } from './ui/itineraries.js';
import { dropNotice } from './ui/trip-state.js';

const root = document.getElementById('app');
const storage = (() => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage disabled; repositories fall back to memory
  }
})();
const demo = new URLSearchParams(location.search).get('demo') === '1';
mountThemeToggle(document.getElementById('theme-toggle'), { storage });

const ctx = await createAppContext({
  demo,
  fetch: (...args) => globalThis.fetch(...args),
  storage,
  // Queued writes never reject to the view, so a stale trip is detected here (real mode).
  onDrop: (item, error) => {
    const { text, reload } = dropNotice(error);
    showToast(text);
    if (reload && location.hash.startsWith('#/trip')) route();
  },
  // A queued write was refused: forget the token so the next on-trip write asks for it again.
  onUnauthorized: () => {
    setToken('');
    showToast('Mã ghi không đúng, vui lòng nhập lại');
  },
});
if (demo) document.getElementById('demo-badge').hidden = false;

// Places: cache first (refreshed in the background), network when there is no cache.
let placesPromise = null;
function loadPlaces() {
  if (!placesPromise) {
    const cached = ctx.places.cached();
    const fresh = ctx.places.refresh().then((r) => r.places);
    placesPromise = cached ? Promise.resolve(cached) : fresh;
    fresh.catch(() => {
      if (!cached) placesPromise = null; // let `Thử lại` try the network again
    });
  }
  return placesPromise;
}

// Plans are regenerated from the saved setup and its seed, so a reload shows the same plans.
let plansMemo = { key: null, value: null };
async function loadPlans() {
  const places = await loadPlaces();
  const setup = loadSetup(storage);
  const { startAt, endAt, rest } = toPlanInput(setup);
  const key = JSON.stringify([setup.startAt, setup.endAt, rest, setup.seed]); // rest carries mustVisit
  if (plansMemo.key !== key || plansMemo.places !== places) {
    const plans = startAt && endAt && endAt > startAt
      ? generatePlans({ places, startAt, endAt, rest, mustVisitIds: rest.mustVisit ?? [], rng: mulberry32(setup.seed) })
      : [];
    plansMemo = { key, places, value: { places, plans } };
  }
  return plansMemo.value;
}

async function applyPlan(plan) {
  try {
    if (!ctx.demo && !getToken() && !(await askToken())) return;
    const active = await ctx.trips.getActive();
    if (active.trip && !confirm('Đang có chuyến đi khác, thay thế?')) return;
    const { startAt, endAt, rest } = toPlanInput(loadSetup(storage));
    await ctx.trips.create({ startAt, endAt, rest, stops: plan.days.flatMap((d) => d.stops) });
    setTripActive(true);
    location.hash = '#/trip';
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') {
      setToken('');
      showToast('Mã ghi không đúng, hãy nhập lại');
    } else {
      showToast('Không áp dụng được lịch trình, hãy thử lại');
    }
  }
}

// Saved itineraries (spec 2026-12-11): writes ask for the token first (real mode) and report errors as toasts.
const WRITE_ERRORS = {
  not_editable: 'Lịch trình này không còn sửa được',
  not_found: 'Không tìm thấy lịch trình',
  active_trip: 'Hãy kết thúc chuyến đang đi trước khi xoá',
  bad_request: 'Dữ liệu chưa hợp lệ (tên tối đa 80 ký tự, cần ít nhất 1 điểm)',
};
async function itineraryWrite(fallback, action) {
  try {
    if (!(await ensureToken({ demo: ctx.demo, ask: askToken }))) return false;
    await action();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.code === 'unauthorized') {
      setToken('');
      showToast('Mã ghi không đúng, hãy nhập lại');
    } else {
      showToast((err instanceof ApiError && WRITE_ERRORS[err.code]) || fallback);
    }
    return false;
  }
}

async function savePlan(plan) {
  let saved = null;
  const ok = await itineraryWrite('Không lưu được lịch trình, hãy thử lại', async () => {
    saved = await savePlanAsItinerary({ trips: ctx.trips, plan, input: toPlanInput(loadSetup(storage)), askName: (def) => prompt('Tên lịch trình', def) });
  });
  if (ok && saved) {
    showToast('Đã lưu lịch trình');
    location.hash = `#/itinerary/${encodeURIComponent(saved.tripId)}`;
  }
}

async function startItinerary(item) {
  let started = false;
  await itineraryWrite('Không bắt đầu được chuyến, hãy thử lại', async () => {
    const active = await ctx.trips.getActive();
    if (active.trip && !confirm('Đang có chuyến đi khác — chuyến đó sẽ bị bỏ. Bắt đầu chuyến này?')) return;
    await ctx.trips.activate(item.tripId);
    started = true;
  });
  if (started) {
    setTripActive(true);
    location.hash = '#/trip';
  }
}

async function deleteItinerary(item) {
  if (!confirm(`Xoá lịch trình "${item.name}"?`)) return;
  if (await itineraryWrite('Không xoá được lịch trình, hãy thử lại', () => ctx.trips.remove(item.tripId))) {
    showToast('Đã xoá lịch trình');
    if (location.hash === '#/itineraries') route();
    else location.hash = '#/itineraries';
  }
}

async function saveItinerary(input) {
  const ok = await itineraryWrite('Không lưu được lịch trình, hãy thử lại', () => ctx.trips.save(input));
  if (ok) showToast('Đã lưu lịch trình');
  return ok;
}

// Bottom bar (spec 8 + itineraries): always links to the saved itineraries; adds the active trip while there is
// one. body.has-trip-bar reserves room for it.
const tripLink = el('a', { href: '#/trip', class: 'trip-link' }, el('span', { 'aria-hidden': 'true' }, '🧳'), 'Chuyến đang đi');
const tripBar = el('nav', { class: 'trip-bar', 'aria-label': 'Điều hướng' },
  el('a', { href: '#/itineraries', class: 'itin-link' }, el('span', { 'aria-hidden': 'true' }, '🗂️'), 'Lịch trình'));
document.body.append(tripBar);
document.body.classList.add('has-trip-bar');
function setTripActive(active) {
  if (active && !tripLink.isConnected) tripBar.append(tripLink);
  if (!active) tripLink.remove();
}

// Leaving the itinerary editor with unsaved changes asks first (hash navigation and page unload).
let leaveGuard = null;
let currentHash = location.hash;
let restoring = false;
const dirty = () => Boolean(leaveGuard?.dirty());
window.addEventListener('beforeunload', (event) => {
  if (!dirty()) return;
  event.preventDefault();
  event.returnValue = ''; // older browsers only ask when returnValue is set
});
function onHashChange() {
  if (restoring) {
    restoring = false;
    return;
  }
  if (dirty() && !confirm('Có thay đổi chưa lưu. Rời trang?')) {
    restoring = true;
    location.hash = currentHash;
    return;
  }
  route();
}

function route() {
  // A fresh container per navigation: late async renders land in a detached node.
  const view = el('div', { class: 'view' });
  leaveGuard = null;
  currentHash = location.hash;
  root.replaceChildren(view);
  window.scrollTo(0, 0);
  if (!ctx.configured) return renderError(view, 'Chưa cấu hình API');

  const hash = location.hash || '#/setup';
  const detail = /^#\/plan\/(.+)$/.exec(hash);
  const itinerary = /^#\/itinerary\/([^/]+)(\/edit)?$/.exec(hash);
  if (hash === '#/plans') return renderPlans(view, { loadPlans, onRetry: route });
  if (detail) {
    return renderPlanDetail(view, { planId: decodeURIComponent(detail[1]), loadPlans, trips: ctx.trips, onApply: applyPlan, onSave: savePlan, onRetry: route });
  }
  if (hash === '#/itineraries') {
    return renderItineraries(view, { trips: ctx.trips, onStart: startItinerary, onDelete: deleteItinerary, onRetry: route });
  }
  if (itinerary) {
    const tripId = decodeURIComponent(itinerary[1]);
    if (itinerary[2]) {
      return renderItineraryEdit(view, { tripId, trips: ctx.trips, loadPlaces, onSave: saveItinerary, setLeaveGuard: (g) => { leaveGuard = g; }, onRetry: route });
    }
    return renderItinerary(view, { tripId, trips: ctx.trips, loadPlaces, onStart: startItinerary, onDelete: deleteItinerary, onRetry: route });
  }
  if (hash === '#/trip') {
    const confirmToken = () => ensureToken({ demo: ctx.demo, ask: askToken });
    return renderTrip(view, { trips: ctx.trips, loadPlaces, onActiveChange: setTripActive, ensureToken: confirmToken });
  }
  return renderSetup(view, { storage, loadPlaces, onSubmit: () => { location.hash = '#/plans'; } });
}

window.addEventListener('hashchange', onHashChange);
route();
if (ctx.configured) {
  ctx.trips.getActive().then(({ trip }) => setTripActive(Boolean(trip)), () => {}); // bar stays hidden when offline
}

if (!ctx.demo && ctx.configured) {
  ctx.queue.attachOnlineListener();
  const flush = () => ctx.queue.flush().catch(() => {});
  flush();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') flush();
  });
}
