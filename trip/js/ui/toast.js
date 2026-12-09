import { el } from './dom.js';

const TOAST_MS = 4000;

/** Show a short non-blocking message at the bottom of the screen. */
export function showToast(text) {
  const toast = el('div', { class: 'toast', role: 'status' }, text);
  document.body.append(toast);
  setTimeout(() => toast.remove(), TOAST_MS);
}
