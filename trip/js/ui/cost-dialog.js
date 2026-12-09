import { el } from './dom.js';
import { parseCostK } from './trip-state.js';

/**
 * Ask what this stop cost, typed in thousands (spec 7.5). Resolves {cost} on `Lưu` (cost in VND, null when empty),
 * {cost: null} on `Bỏ qua`, and null when dismissed with Escape (the stop stays unfinished).
 */
export function askCost() {
  return new Promise((resolve) => {
    const input = el('input', { type: 'text', id: 'cost-input', inputmode: 'numeric', autocomplete: 'off', 'aria-describedby': 'cost-error' });
    const error = el('p', { class: 'error', id: 'cost-error', hidden: true }, 'Nhập số nghìn đồng, ví dụ 120');
    // `Lưu` is the only submit button, so Enter / Go in the input saves the typed cost.
    const skip = el('button', { type: 'button' }, 'Bỏ qua');
    const form = el(
      'form',
      { method: 'dialog', novalidate: true },
      el('h2', { id: 'cost-title' }, 'Giá lần này'),
      el('label', { for: 'cost-input' }, 'Giá (nghìn đồng)'),
      el('div', { class: 'cost-row' }, input, el('span', { class: 'cost-suffix' }, 'k')),
      error,
      el(
        'div',
        { class: 'actions' },
        skip,
        el('button', { type: 'submit', value: 'save', class: 'primary' }, 'Lưu'),
      ),
    );
    const dialog = el('dialog', { class: 'dialog cost-dialog', 'aria-labelledby': 'cost-title' }, form);
    let result = null;
    skip.addEventListener('click', () => {
      result = { cost: null };
      dialog.close();
    });
    form.addEventListener('submit', (event) => {
      const parsed = parseCostK(input.value);
      if (!parsed.ok) {
        event.preventDefault();
        error.hidden = false;
        input.focus();
        return;
      }
      result = { cost: parsed.cost };
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
