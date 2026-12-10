// Beam pruning and final plan selection for the planner: keeps variety alive during the search and returns
// the best plan plus the most different ones. A state's stops are [{stop, day, token: 'slot=diversityKey'}].
import { MAX_PLANS, CANDIDATES } from './config.js';

const PREFIX_CAP = 2; // beam states allowed per slot→key sequence so far, so variety survives pruning
const DAY0_WEIGHT = 3; // a differing first-day position counts this much in plan distance
const DAY0_CAP = 4; // beam states per day-0 sequence (CANDIDATES / MAX_PLANS), so first days stay varied

const tokensByDay = (state) => {
  const byDay = new Map();
  for (const { day, token } of state.stops) byDay.set(day, [...(byDay.get(day) ?? []), token]);
  return byDay;
};
export const signatureOf = (state) => [...tokensByDay(state)].map(([day, tokens]) => `${day}:${tokens.join('>')}`).join('|');

// Count of per-day slot→key positions that differ (a missing stop counts as different); day 0 weighs more.
function distance(a, b) {
  let d = 0;
  for (const index of new Set([...a.byDay.keys(), ...b.byDay.keys()])) {
    const ka = a.byDay.get(index) ?? [];
    const kb = b.byDay.get(index) ?? [];
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      if (ka[i] !== kb[i]) d += index === 0 ? DAY0_WEIGHT : 1;
    }
  }
  return d;
}

const beamKey = (s) => s.score + s.skip;
// Plans compare by must-visit places placed, then main slots filled (breakfast / lunch / dinner / late), then score.
const byQuality = (a, b) => (b.mustPlaced ?? 0) - (a.mustPlaced ?? 0) || b.mainFilled - a.mainFilled || a.score - b.score;

// Keep the best expansions, at most PREFIX_CAP per sequence so far and DAY0_CAP per day-0 sequence
// (so plans with different first days survive later-day pruning); leftovers fill free places.
// States placing more must-visit places come first, so they are never pruned for ones placing fewer.
export function prune(expansions, cap = CANDIDATES) {
  const perPrefix = new Map();
  const perDay0 = new Map();
  const kept = [];
  const overflow = [];
  for (const state of expansions.sort((a, b) => (b.mustPlaced ?? 0) - (a.mustPlaced ?? 0) || beamKey(a) - beamKey(b))) {
    const prefix = signatureOf(state);
    const n = perPrefix.get(prefix) ?? 0;
    if (n >= PREFIX_CAP) continue;
    const day0 = prefix.split('|')[0];
    const m = perDay0.get(day0) ?? 0;
    if (m >= DAY0_CAP) {
      overflow.push(state);
      continue;
    }
    perPrefix.set(prefix, n + 1);
    perDay0.set(day0, m + 1);
    kept.push(state);
    if (kept.length === cap) return kept;
  }
  return [...kept, ...overflow.slice(0, cap - kept.length)];
}

// Greedy max-min distance pick from `remaining` until `picked` holds MAX_PLANS.
function pickFarthest(picked, remaining) {
  while (picked.length < MAX_PLANS && remaining.length) {
    let bestIdx = 0;
    let bestDist = -1;
    remaining.forEach((cand, i) => {
      const d = Math.min(...picked.map((p) => distance(p, cand)));
      if (d > bestDist) [bestIdx, bestDist] = [i, d]; // ties keep the earlier (better-ranked) one
    });
    picked.push(remaining.splice(bestIdx, 1)[0]);
  }
}

// Best plan first, then the most different ones among plans placing as many must-visit places and filling as
// many main slots; one main slot fewer is only used when that tier runs out.
export function selectDiverse(finished) {
  const best = new Map();
  for (const state of finished.filter((s) => s.stops.length > 0).sort(byQuality)) {
    const signature = signatureOf(state);
    if (!best.has(signature)) best.set(signature, Object.assign(state, { signature, byDay: tokensByDay(state) }));
  }
  // Every returned plan holds as many must-visit places as the best one.
  const most = Math.max(0, ...[...best.values()].map((s) => s.mustPlaced ?? 0));
  const pool = [...best.values()].filter((s) => (s.mustPlaced ?? 0) === most);
  if (!pool.length) return [];
  const top = pool[0].mainFilled;
  const picked = [pool[0]];
  pickFarthest(picked, pool.slice(1).filter((s) => s.mainFilled === top));
  pickFarthest(picked, pool.filter((s) => s.mainFilled === top - 1));
  return picked;
}
