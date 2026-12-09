// Невеликі елементи інтерфейсу: повідомлення, діалоги, пошуковий список.

import { escapeHtml, escapeAttr, uid } from './util.js';

let toastRegion = null;

function ensureToastRegion() {
  if (!toastRegion || !toastRegion.isConnected) {
    toastRegion = document.getElementById('toast-region');
    if (!toastRegion) {
      toastRegion = document.createElement('div');
      toastRegion.id = 'toast-region';
      toastRegion.className = 'toast-region';
      toastRegion.setAttribute('aria-live', 'polite');
      toastRegion.setAttribute('aria-atomic', 'false');
      document.body.appendChild(toastRegion);
    }
  }
  return toastRegion;
}

const TOAST_ICONS = {
  success: '✓',
  error: '!',
  warning: '!',
  info: 'i'
};

export function toast(message, type = 'success', options = {}) {
  const region = ensureToastRegion();
  const element = document.createElement('div');
  element.className = `toast toast-${type}`;
  element.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = TOAST_ICONS[type] || 'i';
  const text = document.createElement('div');
  text.className = 'toast-text';
  text.textContent = message;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Закрити повідомлення');
  close.textContent = '×';
  close.addEventListener('click', () => element.remove());
  element.append(icon, text, close);
  region.appendChild(element);

  const duration = options.duration ?? (type === 'error' ? 9000 : 4500);
  if (duration > 0) {
    setTimeout(() => {
      element.classList.add('toast-leaving');
      setTimeout(() => element.remove(), 220);
    }, duration);
  }
  return element;
}

export function setBusy(button, busy, busyLabel = 'Збереження…') {
  if (!button) return;
  if (busy) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.classList.add('is-busy');
    button.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(busyLabel)}</span>`;
  } else {
    button.disabled = false;
    button.classList.remove('is-busy');
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

export function openDialog(options = {}) {
  const {
    title = '',
    body = '',
    confirmLabel = 'OK',
    cancelLabel = 'Скасувати',
    hideCancel = false,
    danger = false,
    confirmDisabled = false,
    wide = false
  } = options;

  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = `dialog${wide ? ' dialog-wide' : ''}`;
    const form = document.createElement('div');
    form.className = 'dialog-inner';
    form.innerHTML = `
      <div class="dialog-head">
        <h2 class="dialog-title">${escapeHtml(title)}</h2>
        <button type="button" class="icon-button dialog-close" aria-label="Закрити">×</button>
      </div>
      <div class="dialog-body"></div>
      <div class="dialog-actions">
        ${hideCancel ? '' : `<button type="button" class="btn btn-secondary dialog-cancel">${escapeHtml(cancelLabel)}</button>`}
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} dialog-confirm" ${confirmDisabled ? 'disabled' : ''}>${escapeHtml(confirmLabel)}</button>
      </div>
    `;
    const bodyElement = form.querySelector('.dialog-body');
    if (body instanceof Node) bodyElement.appendChild(body);
    else bodyElement.innerHTML = body;
    dialog.appendChild(form);
    document.body.appendChild(dialog);

    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    };

    form.querySelector('.dialog-close').addEventListener('click', () => finish(false));
    form.querySelector('.dialog-cancel')?.addEventListener('click', () => finish(false));
    form.querySelector('.dialog-confirm').addEventListener('click', () => finish(true));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) finish(false);
    });

    if (document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('combo-input')) {
      document.activeElement.blur();
    }
    dialog.showModal();
    const focusTarget =
      dialog.querySelector('[data-autofocus]') ||
      dialog.querySelector('.dialog-confirm') ||
      dialog.querySelector('button');
    focusTarget?.focus();
  });
}

export function confirmDialog(options = {}) {
  return openDialog({
    title: options.title || 'Підтвердження',
    body: options.body || `<p>${escapeHtml(options.message || '')}</p>`,
    confirmLabel: options.confirmLabel || 'Підтвердити',
    cancelLabel: options.cancelLabel || 'Скасувати',
    danger: Boolean(options.danger),
    hideCancel: false
  });
}

export function alertDialog(options = {}) {
  return openDialog({
    title: options.title || 'Повідомлення',
    body: options.body || `<p>${escapeHtml(options.message || '')}</p>`,
    confirmLabel: options.confirmLabel || 'Зрозуміло',
    hideCancel: true,
    danger: Boolean(options.danger)
  });
}

// ---------------------------------------------------------------------------
// Пошуковий випадаючий список.
// items: [{ id, label, archived?, hint? }]
// ---------------------------------------------------------------------------

export function createCombobox(options = {}) {
  const {
    items = [],
    value = null,
    placeholder = 'Почніть вводити для пошуку…',
    emptyText = 'Не вибрано',
    emptyListText = 'Нічого не знайдено',
    allowClear = true,
    onChange = () => {},
    id = `combo-${uid()}`,
    ariaLabel = ''
  } = options;

  let currentItems = [...items];
  let selectedId = value;
  let selectedLabel = options.valueLabel || '';
  let query = '';
  let filtered = [];
  let activeIndex = -1;
  let isOpen = false;

  const root = document.createElement('div');
  root.className = 'combo';
  root.innerHTML = `
    <div class="combo-control">
      <input type="text" class="combo-input" id="${escapeAttr(id)}" role="combobox"
        aria-autocomplete="list" aria-expanded="false" autocomplete="off"
        spellcheck="false" placeholder="${escapeAttr(placeholder)}"
        ${ariaLabel ? `aria-label="${escapeAttr(ariaLabel)}"` : ''}>
      <button type="button" class="combo-clear" tabindex="-1" aria-label="Очистити вибір" hidden>×</button>
      <button type="button" class="combo-toggle" tabindex="-1" aria-label="Відкрити список">▾</button>
    </div>
    <div class="combo-list" role="listbox" hidden></div>
  `;
  const input = root.querySelector('.combo-input');
  const clearButton = root.querySelector('.combo-clear');
  const toggleButton = root.querySelector('.combo-toggle');
  const list = root.querySelector('.combo-list');
  list.id = `${id}-list`;
  input.setAttribute('aria-controls', list.id);

  function findItem(itemId) {
    return currentItems.find((item) => item.id === itemId) || null;
  }

  function refreshInput() {
    const item = findItem(selectedId);
    const label = item ? item.label : selectedLabel;
    if (!isOpen) input.value = label || '';
    clearButton.hidden = !allowClear || !(selectedId || selectedLabel);
    input.placeholder = label ? '' : placeholder;
  }

  function renderList() {
    const needle = query.trim().toLocaleLowerCase('uk');
    filtered = currentItems.filter((item) => {
      if (!needle) return true;
      return String(item.label).toLocaleLowerCase('uk').includes(needle);
    });
    if (activeIndex >= filtered.length) activeIndex = filtered.length - 1;
    if (activeIndex < 0 && filtered.length) activeIndex = 0;

    const rows = [];
    if (allowClear) {
      rows.push(`
        <button type="button" class="combo-option combo-option-clear" role="option" data-id=""
          aria-selected="${!selectedId && !selectedLabel ? 'true' : 'false'}">
          <span class="combo-option-label">— ${escapeHtml(emptyText)} —</span>
        </button>
      `);
    }
    filtered.forEach((item, index) => {
      const selected = item.id === selectedId;
      rows.push(`
        <button type="button" class="combo-option${selected ? ' is-selected' : ''}${index === activeIndex ? ' is-active' : ''}"
          role="option" data-id="${escapeAttr(item.id)}" aria-selected="${selected ? 'true' : 'false'}">
          <span class="combo-option-label">${escapeHtml(item.label)}</span>
          ${item.archived ? '<span class="badge badge-muted">архів</span>' : ''}
          ${item.hint ? `<span class="combo-option-hint">${escapeHtml(item.hint)}</span>` : ''}
        </button>
      `);
    });
    if (!filtered.length) {
      const emptyMessage = needle ? 'Нічого не знайдено' : emptyListText;
      rows.push(`<div class="combo-empty">${escapeHtml(emptyMessage)}</div>`);
    }
    list.innerHTML = rows.join('');
  }

  let focusFromPointer = false;
  let suppressOpenOnFocus = false;

  function openList({ fromInput = false } = {}) {
    if (isOpen) return;
    isOpen = true;
    query = fromInput ? input.value : '';
    activeIndex = Math.max(0, currentItems.findIndex((item) => item.id === selectedId));
    renderList();
    list.hidden = false;
    root.classList.add('is-open');
    input.setAttribute('aria-expanded', 'true');
    if (!fromInput) {
      if (selectedId || selectedLabel) {
        input.select();
      } else {
        input.value = '';
      }
    }
    positionList();
  }

  function positionList() {
    // Список розташований у потоці під полем; на вузьких екранах
    // обмежуємо висоту через CSS. Нічого додатково обчислювати не потрібно.
  }

  function closeList(restore = true) {
    if (!isOpen) return;
    isOpen = false;
    list.hidden = true;
    root.classList.remove('is-open');
    input.setAttribute('aria-expanded', 'false');
    if (restore) refreshInput();
  }

  function choose(itemId) {
    selectedId = itemId || null;
    const item = findItem(selectedId);
    selectedLabel = item ? item.label : '';
    closeList(false);
    refreshInput();
    onChange(item || null);
  }

  function updateActive(delta) {
    if (!filtered.length) return;
    const start = activeIndex < 0 ? (delta > 0 ? -1 : 0) : activeIndex;
    activeIndex = (start + delta + filtered.length) % filtered.length;
    renderList();
    list.querySelector('.combo-option.is-active')?.scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('mousedown', () => {
    focusFromPointer = document.activeElement !== input && !isOpen;
  });
  input.addEventListener('focus', () => {
    if (!suppressOpenOnFocus) openList();
  });
  input.addEventListener('click', () => {
    if (!isOpen) {
      openList();
    } else if (
      focusFromPointer &&
      (selectedId || selectedLabel) &&
      input.selectionStart === input.selectionEnd
    ) {
      input.select();
    }
    focusFromPointer = false;
  });
  input.addEventListener('input', () => {
    focusFromPointer = false;
    if (!isOpen) openList({ fromInput: true });
    query = input.value;
    activeIndex = 0;
    renderList();
  });
  input.addEventListener('keydown', (event) => {
    focusFromPointer = false;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) openList();
      else updateActive(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) openList();
      else updateActive(-1);
    } else if (event.key === 'Enter') {
      if (isOpen) {
        event.preventDefault();
        if (activeIndex >= 0 && filtered[activeIndex]) choose(filtered[activeIndex].id);
        else closeList();
      }
    } else if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        closeList();
      }
    } else if (event.key === 'Tab') {
      closeList();
    }
  });
  input.addEventListener('blur', () => {
    focusFromPointer = false;
    setTimeout(() => {
      if (!root.contains(document.activeElement)) closeList();
    }, 80);
  });

  toggleButton.addEventListener('mousedown', (event) => event.preventDefault());
  toggleButton.addEventListener('click', () => {
    if (isOpen) closeList();
    else {
      input.focus();
      openList();
    }
  });

  clearButton.addEventListener('mousedown', (event) => event.preventDefault());
  clearButton.addEventListener('click', () => {
    choose(null);
    input.focus();
  });

  list.addEventListener('mousedown', (event) => {
    const option = event.target.closest('.combo-option');
    if (!option) return;
    event.preventDefault();
    choose(option.dataset.id || null);
  });

  const outsideHandler = (event) => {
    if (!root.isConnected) {
      document.removeEventListener('pointerdown', outsideHandler);
      return;
    }
    if (!root.contains(event.target)) closeList();
  };
  document.addEventListener('pointerdown', outsideHandler);

  function setItems(nextItems, options = {}) {
    currentItems = [...nextItems];
    if (options.keepSelection === false) {
      selectedId = null;
      selectedLabel = '';
    }
    if (selectedId && !findItem(selectedId)) {
      if (options.keepMissing) {
        // Залишаємо підпис, навіть якщо елемента немає в активному списку.
        if (!selectedLabel) selectedLabel = options.missingLabel || '';
      } else {
        selectedId = null;
        selectedLabel = '';
      }
    }
    refreshInput();
  }

  function setSelected(itemId, options = {}) {
    selectedId = itemId || null;
    const item = findItem(selectedId);
    selectedLabel = item ? item.label : options.label || '';
    closeList(false);
    refreshInput();
    if (!options.silent) onChange(item || null);
  }

  refreshInput();
  if (selectedId && !findItem(selectedId) && selectedLabel) {
    // Підпис переданий явно, наприклад для архівного значення.
    refreshInput();
  }

  return {
    root,
    input,
    getSelectedId: () => selectedId,
    getSelectedItem: () => findItem(selectedId),
    setItems,
    setSelected,
    focus: (focusOptions = {}) => {
      const { open = true, preventScroll = false } = focusOptions;
      if (!open) suppressOpenOnFocus = true;
      try {
        input.focus({ preventScroll });
      } finally {
        suppressOpenOnFocus = false;
      }
    },
    open: openList,
    close: closeList
  };
}

export const ICONS = {
  journal:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10a2 2 0 0 1 2 2v16l-7-4-7 4V5a2 2 0 0 1 2-2Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 7h6M9 11h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  list:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="4.5" cy="6" r="1.5" fill="currentColor"/><circle cx="4.5" cy="12" r="1.5" fill="currentColor"/><circle cx="4.5" cy="18" r="1.5" fill="currentColor"/></svg>',
  excel:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3 9h18M9 9v11M15 9v11M3 14.5h18" stroke="currentColor" stroke-width="1.4"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 8.98 19.36a1.7 1.7 0 0 0-1.87.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.62 15a1.7 1.7 0 0 0-1.54-1.03H3v-4h.08A1.7 1.7 0 0 0 4.62 8.94a1.7 1.7 0 0 0-.34-1.87l-.06-.06L7.05 4.18l.06.06a1.7 1.7 0 0 0 1.87.34A1.7 1.7 0 0 0 10.01 3H14v.08a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06 2.83 2.83-.06.06a1.7 1.7 0 0 0-.34 1.87A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  dictionaries:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v17H7.5A2.5 2.5 0 0 0 5 21.5v-17Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M5 18.5A2.5 2.5 0 0 1 7.5 16H19v5H7.5A2.5 2.5 0 0 1 5 18.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M9 6.5h6M9 10h6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  backup:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4.5 5.5v6c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-6M4.5 11.5v6c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-6" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m13.5 7.5 3 3" stroke="currentColor" stroke-width="1.7"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  archive: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5 8v12h14V8M10 12h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  restore: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 2.3 6.4M4 5v5h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  starFilled: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8L12 3.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h12l3 3v13H4V4h1Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M8 4v6h8V4M8 20v-6h8v6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  download: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 20h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V9m0 0 4.5 4.5M12 9 7.5 13.5M4 4h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 9v5M12 17.5v.1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 11v6M12 7.5v.1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>'
};

export function icon(name, className = '') {
  return `<span class="icon ${className}" aria-hidden="true">${ICONS[name] || ''}</span>`;
}
