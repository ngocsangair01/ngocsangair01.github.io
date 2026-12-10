// Light/dark theme preference (spec "Giao diện"): Tự động → Sáng → Tối, stored as JSON under `ui.theme`.
// The inline script in each page's <head> applies a saved light/dark before first paint; this module owns
// the toggle. 'auto' leaves data-theme unset so the CSS follows prefers-color-scheme.
import { safeStorage, readJson, writeJson } from '../data/safe-storage.js';

export const THEME_KEY = 'ui.theme';
const ORDER = ['auto', 'light', 'dark'];
const LABELS = {
  auto: { icon: '🌗', text: 'Tự động' },
  light: { icon: '☀️', text: 'Sáng' },
  dark: { icon: '🌙', text: 'Tối' },
};

/** auto -> light -> dark -> auto; an unknown value restarts at light. */
export const nextTheme = (pref) => (ORDER.includes(pref) ? ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length] : 'light');

/** The theme actually shown: the preference, or the system's when the preference is auto/unknown. */
export const resolveTheme = (pref, systemDark) => (pref === 'light' || pref === 'dark' ? pref : systemDark ? 'dark' : 'light');

export function readTheme(storage) {
  const value = readJson(safeStorage(storage), THEME_KEY);
  return ORDER.includes(value) ? value : 'auto';
}

export const saveTheme = (storage, pref) => writeJson(safeStorage(storage), THEME_KEY, pref);

export const themeLabel = (pref) => ({ ...(LABELS[pref] ?? LABELS.auto) });

/** Set data-theme on <html> ('auto' removes it) and keep the browser's theme-color in step. */
export function applyTheme(doc, pref, systemDark) {
  const root = doc.documentElement;
  if (pref === 'light' || pref === 'dark') root.dataset.theme = pref;
  else delete root.dataset.theme;
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolveTheme(pref, systemDark) === 'dark' ? '#14161B' : '#FBF7F2');
}

/**
 * Wire a header button to cycle the theme. Its text shows the current preference; in auto, a system
 * change only needs the theme-color meta updated (the CSS media query does the rest).
 */
export function mountThemeToggle(button, { doc = document, storage = null, media = globalThis.matchMedia?.('(prefers-color-scheme: dark)') } = {}) {
  let pref = readTheme(storage);
  const systemDark = () => Boolean(media?.matches);
  const show = () => {
    const { icon, text } = themeLabel(pref);
    const iconNode = doc.createElement('span');
    iconNode.setAttribute('aria-hidden', 'true');
    iconNode.textContent = icon;
    const textNode = doc.createElement('span');
    textNode.className = 'toggle-text';
    textNode.textContent = text;
    button.replaceChildren(iconNode, textNode);
    button.setAttribute('aria-label', `Giao diện: ${text}. Bấm để đổi`);
    button.hidden = false;
  };
  applyTheme(doc, pref, systemDark());
  show();
  button.addEventListener('click', () => {
    pref = nextTheme(pref);
    saveTheme(storage, pref);
    applyTheme(doc, pref, systemDark());
    show();
  });
  media?.addEventListener?.('change', () => applyTheme(doc, pref, systemDark()));
}
