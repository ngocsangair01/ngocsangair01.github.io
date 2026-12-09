import { el } from './dom.js';
import { setToken } from '../data/token.js';

/**
 * Ask for the write token. Resolves true when a token was saved, false on `Huỷ` / Escape.
 * The value goes straight to token storage; it is never logged or shown.
 */
export function askToken() {
  return new Promise((resolve) => {
    const input = el('input', { type: 'password', id: 'token-input', autocomplete: 'off', required: true });
    const dialog = el(
      'dialog',
      { class: 'dialog', 'aria-labelledby': 'token-title' },
      el(
        'form',
        { method: 'dialog' },
        el('h2', { id: 'token-title' }, 'Nhập mã ghi'),
        el('p', { class: 'muted' }, 'Cần mã để lưu chuyến đi lên Google Sheet.'),
        el('label', { for: 'token-input' }, 'Mã'),
        input,
        el(
          'div',
          { class: 'actions' },
          el('button', { type: 'submit', value: 'cancel', formnovalidate: true }, 'Huỷ'),
          el('button', { type: 'submit', value: 'save', class: 'primary' }, 'Lưu'),
        ),
      ),
    );
    dialog.addEventListener('close', () => {
      const value = dialog.returnValue === 'save' ? input.value.trim() : '';
      input.value = '';
      dialog.remove();
      if (value) setToken(value);
      resolve(Boolean(value));
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
