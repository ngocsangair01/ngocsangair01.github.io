// Entry point: builds the app context and routes #/setup, #/plans, #/plan/:id, #/trip.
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

// Bottom bar (spec 8): every screen links to the active trip. body.has-trip-bar reserves room for it.
const tripBar = el('nav', { class: 'trip-bar', 'aria-label': 'Chuyến đi' }, el('a', { href: '#/trip' }, el('span', { 'aria-hidden': 'true' }, '🧳'), 'Chuyến đang đi'));
function setTripActive(active) {
  if (active && !tripBar.isConnected) document.body.append(tripBar);
  if (!active) tripBar.remove();
  document.body.classList.toggle('has-trip-bar', active);
}

function route() {
  // A fresh container per navigation: late async renders land in a detached node.
  const view = el('div', { class: 'view' });
  root.replaceChildren(view);
  window.scrollTo(0, 0);
  if (!ctx.configured) return renderError(view, 'Chưa cấu hình API');

  const hash = location.hash || '#/setup';
  const detail = /^#\/plan\/(.+)$/.exec(hash);
  if (hash === '#/plans') return renderPlans(view, { loadPlans, onRetry: route });
  if (detail) {
    return renderPlanDetail(view, { planId: decodeURIComponent(detail[1]), loadPlans, trips: ctx.trips, onApply: applyPlan, onRetry: route });
  }
  if (hash === '#/trip') {
    const confirmToken = () => ensureToken({ demo: ctx.demo, ask: askToken });
    return renderTrip(view, { trips: ctx.trips, loadPlaces, onActiveChange: setTripActive, ensureToken: confirmToken });
  }
  return renderSetup(view, { storage, loadPlaces, onSubmit: () => { location.hash = '#/plans'; } });
}

window.addEventListener('hashchange', route);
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
