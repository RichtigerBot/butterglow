// Small messages at the top centre that go away by themselves ("Added to favourites", "Backup read").
// Messages that block the start (errors, "click to start") stay in the big status box in the middle.
import { onLanguageChange, t } from '../i18n/i18n.js';

const DEFAULT_SECONDS = 2.6;
const MAX_SHOWN = 3;
const LEAVE_MS = 200;

export function createToasts(container) {
  const shown = new Map(); // id → toast
  let counter = 0;

  function remove(toast) {
    if (!shown.has(toast.id)) return;
    shown.delete(toast.id);
    clearTimeout(toast.timer);
    toast.node.classList.add('leaving');
    setTimeout(() => toast.node.remove(), LEAVE_MS);
  }

  function schedule(toast) {
    clearTimeout(toast.timer);
    if (toast.seconds > 0) toast.timer = setTimeout(() => remove(toast), toast.seconds * 1000);
  }

  // `message`: a function, so the text follows a language switch. `seconds: 0` keeps it until dismissed.
  // The same `id` replaces a message instead of stacking a second one.
  function show(message, { kind = 'info', seconds = DEFAULT_SECONDS, id = `toast-${++counter}` } = {}) {
    const existing = shown.get(id);
    if (existing) {
      existing.message = message;
      existing.text.textContent = message();
      existing.node.dataset.kind = kind;
      existing.seconds = seconds;
      schedule(existing);
      return { dismiss: () => remove(existing) };
    }
    const node = document.createElement('div');
    node.className = 'toast';
    node.dataset.kind = kind;
    node.dataset.id = id;
    const text = document.createElement('span');
    text.textContent = message();
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.textContent = '×';
    close.setAttribute('aria-label', t('toast.close'));
    node.append(text, close);
    const toast = { id, node, text, message, seconds, timer: null };
    close.addEventListener('click', () => remove(toast));
    // While the mouse is on it, it stays.
    node.addEventListener('mouseenter', () => clearTimeout(toast.timer));
    node.addEventListener('mouseleave', () => schedule(toast));
    container.append(node);
    shown.set(id, toast);
    schedule(toast);
    while (shown.size > MAX_SHOWN) remove(shown.values().next().value);
    return { dismiss: () => remove(toast) };
  }

  onLanguageChange(() => {
    for (const toast of shown.values()) toast.text.textContent = toast.message();
  });

  return {
    show,
    dismiss(id) {
      const toast = shown.get(id);
      if (toast) remove(toast);
    },
    get messages() {
      return [...shown.values()].map((toast) => toast.text.textContent);
    },
  };
}
