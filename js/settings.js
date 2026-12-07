// Налаштування: назви стовпчиків, відповідальний, довідники, шаблони,
// стан локального сховища.

import {
  APP_VERSION,
  BACKUP_REMINDER_DAYS,
  COLUMNS,
  DB_NAME,
  DB_VERSION,
  DEFAULT_COLUMN_LABELS,
  DICTIONARY_CONFIG,
  SETTINGS_KEYS,
  STORES,
  TEMPLATE_KINDS,
  TEMPLATE_KIND_ORDER
} from './constants.js';
import {
  deleteEquipmentAndUnlinkInventories,
  deleteRecord,
  getStorageStatus,
  putMany,
  putRecord,
  requestPersistentStorage,
  saveSetting
} from './db.js';
import {
  state,
  loadState,
  activeItems,
  archivedItems,
  defaultItem,
  inventoriesFor,
  normalizeColumnLabels,
  templatesFor,
  unboundInventories
} from './state.js';
import {
  compareText,
  daysSince,
  escapeAttr,
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatNumber,
  pluralize,
  singleLine,
  sortBy,
  uid
} from './util.js';
import { confirmDialog, icon, setBusy, toast } from './ui.js';
import { confirmAndClearDatabase, confirmAndResetBrowserData } from './backup.js';

const SETTINGS_SECTIONS = [
  { id: 'columns', label: 'Стовпчики', icon: 'excel' },
  { id: 'responsible', label: 'Відповідальний', icon: 'edit' },
  { id: 'equipment', label: 'Обладнання', icon: 'settings' },
  { id: 'locations', label: 'Локації', icon: 'journal' },
  { id: 'serviceTypes', label: 'Види обслуговування', icon: 'backup' },
  { id: 'templates', label: 'Шаблони', icon: 'copy' },
  { id: 'storage', label: 'Сховище', icon: 'backup' }
];

const TEMPLATE_TAB_ORDER = ['inventory', ...TEMPLATE_KIND_ORDER];

let dictionarySearch = {
  equipment: '',
  locations: '',
  serviceTypes: ''
};
let editingDictionary = { key: null, id: null };
let templateEquipmentId = null;
let templateKind = 'inventory';
let editingTemplateId = null;
let templateSearch = '';

function settingsTitle(section) {
  return SETTINGS_SECTIONS.find((item) => item.id === section)?.label || 'Налаштування';
}

export function renderSettings(container, section = 'columns', sub = '') {
  if (section === 'inventories') {
    templateKind = 'inventory';
    location.hash = '#/settings/templates/inventory';
    return;
  }
  const valid = SETTINGS_SECTIONS.some((item) => item.id === section);
  if (!valid) {
    location.hash = '#/settings/columns';
    return;
  }
  if (section === 'templates' && sub && TEMPLATE_TAB_ORDER.includes(sub)) {
    templateKind = sub;
    editingTemplateId = null;
  }

  const nav = SETTINGS_SECTIONS.map((item, index) => {
    const previous = SETTINGS_SECTIONS[index - 1];
    const divider =
      previous && (item.id === 'equipment' || item.id === 'templates' || item.id === 'storage')
        ? '<div class="settings-nav-divider" aria-hidden="true"></div>'
        : '';
    return `${divider}
      <a class="settings-nav-link${item.id === section ? ' is-active' : ''}" href="#/settings/${item.id}">
        ${icon(item.icon)}<span>${escapeHtml(item.label)}</span>
      </a>`;
  }).join('');

  container.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Налаштування програми</div>
        <h1>${escapeHtml(settingsTitle(section))}</h1>
        <p class="page-subtitle">Довідники та шаблони зберігаються локально. Історичні записи не змінюються при редагуванні довідників.</p>
      </div>
      <a class="btn btn-secondary" href="#/backup">${icon('backup')} Резервні копії</a>
    </div>
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="Розділи налаштувань">${nav}</nav>
      <div class="settings-pane" id="settings-pane"></div>
    </div>
  `;

  renderPane(section);
}

function renderPane(section, options = {}) {
  const current = document.getElementById('settings-pane');
  if (!current) return;
  // Замінюємо контейнер, щоб обробники попереднього розділу не
  // накопичувалися після кожного перерендеру.
  const pane = document.createElement('div');
  pane.className = current.className;
  pane.id = 'settings-pane';
  current.replaceWith(pane);
  if (section === 'columns') renderColumnsPane(pane);
  else if (section === 'responsible') renderResponsiblePane(pane);
  else if (section === 'templates') renderTemplatesPane(pane, options);
  else if (section === 'storage') renderStoragePane(pane);
  else if (DICTIONARY_CONFIG[section]) renderDictionaryPane(pane, section, options);
}

// ---------------------------------------------------------------------------
// Стовпчики
// ---------------------------------------------------------------------------

function renderColumnsPane(pane) {
  const labels = state.columns;
  pane.innerHTML = `
    <section class="card settings-card">
      <div class="settings-section-head">
        <div>
          <h2>Назви стовпчиків</h2>
          <p>Заголовки можна змінювати. Порядок 14 колонок фіксований, щоб експорт у Excel завжди збігався з журналом.</p>
        </div>
        <span class="badge badge-info">14 колонок</span>
      </div>
      <form id="columns-form">
        <div class="column-list">
          ${COLUMNS.map(
            (column, index) => `
            <div class="column-row">
              <span class="column-index">${index + 1}</span>
              <div class="field">
                <label for="column-label-${index}">${escapeHtml(column.defaultLabel)}</label>
                <input class="input" id="column-label-${index}" data-column-index="${index}"
                  maxlength="120" value="${escapeAttr(labels[index])}" autocomplete="off">
              </div>
              <code class="column-key" title="Внутрішній ключ поля">${escapeHtml(column.key)}</code>
            </div>`
          ).join('')}
        </div>
        <div id="columns-alert"></div>
        <div class="settings-actions">
          <button type="submit" class="btn btn-primary">${icon('save')} Зберегти назви</button>
          <button type="button" class="btn btn-secondary" id="columns-reset">Скинути до стандартних</button>
        </div>
      </form>
    </section>
  `;

  const form = document.getElementById('columns-form');
  const alertBox = document.getElementById('columns-alert');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = COLUMNS.map((_, index) => singleLine(document.getElementById(`column-label-${index}`).value));
    if (values.some((value) => !value)) {
      alertBox.innerHTML = `<div class="alert alert-error">${icon('alert')}<div>Усі 14 назв мають бути заповнені.</div></div>`;
      return;
    }
    const normalized = values.map((value) => value.toLocaleLowerCase('uk'));
    if (new Set(normalized).size !== normalized.length) {
      alertBox.innerHTML = `<div class="alert alert-error">${icon('alert')}<div>Назви стовпчиків не повинні повторюватися.</div></div>`;
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    setBusy(button, true);
    try {
      await saveSetting(SETTINGS_KEYS.columns, values);
      state.settings.columns = values;
      state.columns = normalizeColumnLabels(values);
      toast('Назви стовпчиків збережено.', 'success');
      renderPane('columns');
    } catch (error) {
      alertBox.innerHTML = `<div class="alert alert-error">${icon('alert')}<div>${escapeHtml(error.message || 'Не вдалося зберегти назви.')}</div></div>`;
    } finally {
      setBusy(button, false);
    }
  });

  document.getElementById('columns-reset').addEventListener('click', async () => {
    const confirmed = await confirmDialog({
      title: 'Скинути назви стовпчиків?',
      message: 'Буде повернуто стандартні назви з технічного завдання. Дані журналу не зміняться.',
      confirmLabel: 'Скинути назви'
    });
    if (!confirmed) return;
    try {
      await saveSetting(SETTINGS_KEYS.columns, [...DEFAULT_COLUMN_LABELS]);
      state.settings.columns = [...DEFAULT_COLUMN_LABELS];
      state.columns = normalizeColumnLabels(DEFAULT_COLUMN_LABELS);
      toast('Стандартні назви відновлено.', 'success');
      renderPane('columns');
    } catch (error) {
      toast(error.message || 'Не вдалося скинути назви.', 'error');
    }
  });
}

// ---------------------------------------------------------------------------
// Відповідальний
// ---------------------------------------------------------------------------

function renderResponsiblePane(pane) {
  const current = singleLine(state.settings.responsibleName ?? '');
  pane.innerHTML = `
    <section class="card settings-card">
      <div class="settings-section-head">
        <div>
          <h2>Прізвище відповідального</h2>
          <p>Це прізвище автоматично підставляється у кожен новий запис. У вже створених записах зберігається те прізвище, яке було на момент створення.</p>
        </div>
      </div>
      <form id="responsible-form" class="narrow-form">
        <div class="field">
          <label for="responsible-name">Прізвище</label>
          <input class="input" type="text" id="responsible-name" maxlength="120"
            value="${escapeAttr(current)}" placeholder="Наприклад: Іваненко" autocomplete="off">
          <span class="field-hint">Використовується лише одне прізвище. Список працівників не створюється.</span>
        </div>
        <div id="responsible-alert"></div>
        <div class="settings-actions">
          <button type="submit" class="btn btn-primary">${icon('save')} Зберегти прізвище</button>
        </div>
      </form>
    </section>
  `;

  const form = document.getElementById('responsible-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = singleLine(document.getElementById('responsible-name').value);
    const button = form.querySelector('button[type="submit"]');
    setBusy(button, true);
    try {
      await saveSetting(SETTINGS_KEYS.responsibleName, value);
      state.settings.responsibleName = value;
      toast(value ? `Відповідального збережено: ${value}.` : 'Прізвище очищено.', 'success');
      renderPane('responsible');
    } catch (error) {
      document.getElementById('responsible-alert').innerHTML = `<div class="alert alert-error">${icon('alert')}<div>${escapeHtml(error.message || 'Не вдалося зберегти прізвище.')}</div></div>`;
    } finally {
      setBusy(button, false);
    }
  });
}

// ---------------------------------------------------------------------------
// Довідники
// ---------------------------------------------------------------------------

function dictionaryItemName(config, item) {
  return singleLine(item[config.field] || item.name || '');
}

function dictionaryRowHtml(config, item, isArchived) {
  const isEditing = editingDictionary.key === config.stateKey && editingDictionary.id === item.id;
  const name = dictionaryItemName(config, item);
  return `
    <div class="dictionary-row${isArchived ? ' is-archived' : ''}" data-search-name="${escapeAttr(name.toLocaleLowerCase('uk'))}">
      ${
        isEditing
          ? `<input class="input dictionary-edit-input" data-edit-input data-id="${escapeAttr(item.id)}"
              maxlength="300" value="${escapeAttr(name)}" aria-label="Нова назва">`
          : `<div class="dictionary-name">
              <span>${escapeHtml(name)}</span>
              ${item.isDefault && !isArchived ? '<span class="badge badge-success">за замовчуванням</span>' : ''}
              ${isArchived ? '<span class="badge badge-muted">архів</span>' : ''}
            </div>`
      }
      <div class="dictionary-actions">
        ${
          isEditing
            ? `<button type="button" class="icon-button icon-button-success" data-action="save-edit" data-id="${escapeAttr(item.id)}" title="Зберегти" aria-label="Зберегти">${icon('check')}</button>
               <button type="button" class="icon-button" data-action="cancel-edit" title="Скасувати" aria-label="Скасувати">${icon('close')}</button>`
            : `${
                config.hasDefault && !isArchived
                  ? `<button type="button" class="icon-button${item.isDefault ? ' is-default' : ''}" data-action="default" data-id="${escapeAttr(item.id)}"
                      title="${item.isDefault ? 'Значення за замовчуванням' : 'Зробити за замовчуванням'}"
                      aria-label="${item.isDefault ? 'Значення за замовчуванням' : 'Зробити за замовчуванням'}" aria-pressed="${item.isDefault ? 'true' : 'false'}">${icon(item.isDefault ? 'starFilled' : 'star')}</button>`
                  : ''
              }
              ${
                isArchived
                  ? `<button type="button" class="icon-button" data-action="restore" data-id="${escapeAttr(item.id)}" title="Відновити" aria-label="Відновити">${icon('restore')}</button>
                     <button type="button" class="icon-button icon-button-danger" data-action="delete" data-id="${escapeAttr(item.id)}" title="Видалити назавжди" aria-label="Видалити назавжди">${icon('trash')}</button>`
                  : `<button type="button" class="icon-button" data-action="edit" data-id="${escapeAttr(item.id)}" title="Перейменувати" aria-label="Перейменувати">${icon('edit')}</button>
                     <button type="button" class="icon-button icon-button-danger" data-action="archive" data-id="${escapeAttr(item.id)}" title="Архівувати" aria-label="Архівувати">${icon('archive')}</button>`
              }`
        }
      </div>
    </div>
  `;
}

function applyDictionaryFilter() {
  const config = DICTIONARY_CONFIG[document.getElementById('dictionary-pane')?.dataset.key];
  if (!config) return;
  const input = document.getElementById('dictionary-search');
  const needle = singleLine(input?.value || '').toLocaleLowerCase('uk');
  const rows = [...document.querySelectorAll('#settings-pane .dictionary-row')];
  let visible = 0;
  for (const row of rows) {
    const matches = !needle || row.dataset.searchName.includes(needle);
    row.hidden = !matches;
    if (matches) visible += 1;
  }
  const empty = document.getElementById('dictionary-no-results');
  if (empty) empty.hidden = visible > 0;
  const archive = document.getElementById('dictionary-archive');
  if (archive && needle) {
    const archivedVisible = [...archive.querySelectorAll('.dictionary-row')].some((row) => !row.hidden);
    if (archivedVisible) archive.open = true;
  }
}

function renderDictionaryPane(pane, configKey, options = {}) {
  const config = DICTIONARY_CONFIG[configKey];
  const active = activeItems(config.stateKey);
  const archived = archivedItems(config.stateKey);
  const search = dictionarySearch[configKey] || '';
  const currentDefault = defaultItem(config.stateKey);
  const archiveOpenAttr = options.keepArchiveOpen && archived.length ? ' open' : '';

  pane.innerHTML = `
    <section class="card settings-card" id="dictionary-pane" data-key="${configKey}">
      <div class="settings-section-head">
        <div>
          <h2>${escapeHtml(config.title)}</h2>
          <p>${
            configKey === 'equipment'
              ? 'Назви обладнання використовуються у формі та для прив’язки інвентарних номерів і шаблонів. Перейменування не змінює історичні записи.'
              : config.hasDefault
                ? 'Можна визначити одне значення за замовчуванням — воно підставлятиметься у нові записи.'
                : 'Довідник використовується для швидкого вибору у формі.'
          }</p>
        </div>
        <span class="badge badge-info">${formatNumber(active.length)} активних</span>
      </div>

      <form id="dictionary-add-form" class="add-row">
        <div class="field">
          <label for="dictionary-add-input">Додати ${escapeHtml(config.singular)}</label>
          <input class="input" type="text" id="dictionary-add-input" maxlength="300"
            placeholder="${escapeAttr(config.placeholder)}" autocomplete="off" aria-label="Додати ${escapeAttr(config.singular)}">
        </div>
        <button type="submit" class="btn btn-primary">${icon('plus')} Додати</button>
      </form>
      <div id="dictionary-alert"></div>

      <div class="list-toolbar">
        <div class="search-field">
          ${icon('search')}
          <input class="input" type="search" id="dictionary-search" placeholder="Пошук у довіднику…"
            value="${escapeAttr(search)}" autocomplete="off" aria-label="Пошук у довіднику">
        </div>
        <span class="field-hint">${
          currentDefault ? `За замовчуванням: ${escapeHtml(dictionaryItemName(config, currentDefault))}` : 'Значення за замовчуванням не вибрано'
        }</span>
      </div>

      <div class="dictionary-list">
        ${
          active.length
            ? active.map((item) => dictionaryRowHtml(config, item, false)).join('')
            : `<div class="empty-inline">${icon('info')} Активних значень ще немає. Додайте перше.</div>`
        }
      </div>
      <div class="empty-inline" id="dictionary-no-results" hidden>Нічого не знайдено.</div>

      <details class="archive-box" id="dictionary-archive" ${archived.length ? '' : 'hidden'}${archiveOpenAttr}>
        <summary>Архів (${formatNumber(archived.length)})</summary>
        <p class="field-hint">Архівні значення не показуються у формі, але залишаються доступними в історичних записах. З архіву їх можна відновити або видалити назавжди.</p>
        <div class="dictionary-list">
          ${archived.map((item) => dictionaryRowHtml(config, item, true)).join('')}
        </div>
      </details>
    </section>
  `;

  const addForm = document.getElementById('dictionary-add-form');
  const addInput = document.getElementById('dictionary-add-input');
  const alertBox = document.getElementById('dictionary-alert');
  const searchInput = document.getElementById('dictionary-search');
  const searchTimer = () => {
    dictionarySearch[configKey] = searchInput.value;
    applyDictionaryFilter();
  };
  searchInput.addEventListener('input', searchTimer);

  addForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = singleLine(addInput.value);
    if (!text) {
      addInput.focus();
      return;
    }
    const duplicate = state[config.stateKey].find(
      (item) => dictionaryItemName(config, item).toLocaleLowerCase('uk') === text.toLocaleLowerCase('uk')
    );
    if (duplicate) {
      alertBox.innerHTML = `<div class="alert alert-warning">${icon('alert')}<div>${
        duplicate.archived
          ? 'Таке значення вже є в архіві. Відкрийте «Архів» нижче та відновіть його.'
          : 'Таке значення вже є в довіднику.'
      }</div></div>`;
      return;
    }
    const button = addForm.querySelector('button[type="submit"]');
    setBusy(button, true, 'Додавання…');
    try {
      const now = new Date().toISOString();
      const item = {
        id: crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        [config.field]: text,
        name: text,
        archived: false,
        isDefault: false,
        createdAt: now,
        updatedAt: now
      };
      await putRecord(config.store, item);
      state[config.stateKey].push(item);
      toast(`${config.title}: додано «${text}».`, 'success');
      editingDictionary = { key: null, id: null };
      dictionarySearch[configKey] = '';
      renderPane(configKey);
    } catch (error) {
      alertBox.innerHTML = `<div class="alert alert-error">${icon('alert')}<div>${escapeHtml(error.message || 'Не вдалося додати значення.')}</div></div>`;
    } finally {
      setBusy(button, false);
    }
  });

  pane.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.dataset.id;
    const action = button.dataset.action;
    const item = state[config.stateKey].find((row) => row.id === id);
    if (!item) return;

    if (action === 'edit') {
      editingDictionary = { key: config.stateKey, id };
      renderPane(configKey);
      requestAnimationFrame(() => {
        const input = document.querySelector('[data-edit-input]');
        input?.focus();
        input?.select();
      });
      return;
    }
    if (action === 'cancel-edit') {
      editingDictionary = { key: null, id: null };
      renderPane(configKey);
      return;
    }
    if (action === 'save-edit') {
      const input = document.querySelector('[data-edit-input]');
      const text = singleLine(input?.value || '');
      if (!text) {
        toast('Назва не може бути порожньою.', 'warning');
        input?.focus();
        return;
      }
      const duplicate = state[config.stateKey].find(
        (row) =>
          row.id !== id &&
          dictionaryItemName(config, row).toLocaleLowerCase('uk') === text.toLocaleLowerCase('uk')
      );
      if (duplicate) {
        toast('Таке значення вже є в довіднику.', 'warning');
        input?.focus();
        return;
      }
      setBusy(button, true, '…');
      try {
        const updated = { ...item, [config.field]: text, name: text, updatedAt: new Date().toISOString() };
        await putRecord(config.store, updated);
        const index = state[config.stateKey].findIndex((row) => row.id === id);
        if (index >= 0) state[config.stateKey][index] = updated;
        editingDictionary = { key: null, id: null };
        toast('Назву збережено. Історичні записи не змінилися.', 'success');
        renderPane(configKey);
      } catch (error) {
        toast(error.message || 'Не вдалося зберегти назву.', 'error');
      } finally {
        setBusy(button, false);
      }
      return;
    }
    if (action === 'archive') {
      const name = dictionaryItemName(config, item);
      const confirmed = await confirmDialog({
        title: 'Архівувати значення?',
        message: `«${name}» зникне зі списку у формі, але залишиться в історичних записах. Відновити можна в архіві.`,
        confirmLabel: 'Архівувати',
        cancelLabel: 'Залишити',
        danger: true
      });
      if (!confirmed) return;
      try {
        const updated = { ...item, archived: true, isDefault: false, updatedAt: new Date().toISOString() };
        await putRecord(config.store, updated);
        const index = state[config.stateKey].findIndex((row) => row.id === id);
        if (index >= 0) state[config.stateKey][index] = updated;
        toast('Значення переміщено в архів.', 'success');
        renderPane(configKey);
      } catch (error) {
        toast(error.message || 'Не вдалося архівувати значення.', 'error');
      }
      return;
    }
    if (action === 'restore') {
      try {
        const updated = { ...item, archived: false, updatedAt: new Date().toISOString() };
        await putRecord(config.store, updated);
        const index = state[config.stateKey].findIndex((row) => row.id === id);
        if (index >= 0) state[config.stateKey][index] = updated;
        toast('Значення відновлено з архіву.', 'success');
        renderPane(configKey, { keepArchiveOpen: true });
      } catch (error) {
        toast(error.message || 'Не вдалося відновити значення.', 'error');
      }
      return;
    }
    if (action === 'delete') {
      if (!item.archived || button.disabled) return;
      await deleteArchivedDictionaryItem(config, configKey, item, button);
      return;
    }
    if (action === 'default') {
      try {
        const updatedRows = state[config.stateKey].map((row) => ({
          ...row,
          isDefault: row.id === id && !row.archived
        }));
        await putMany(config.store, updatedRows);
        state[config.stateKey] = updatedRows;
        toast(`За замовчуванням: «${dictionaryItemName(config, item)}».`, 'success');
        renderPane(configKey);
      } catch (error) {
        toast(error.message || 'Не вдалося змінити значення за замовчуванням.', 'error');
      }
    }
  });

  pane.addEventListener('keydown', (event) => {
    if (!event.target.matches('[data-edit-input]')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      pane.querySelector('[data-action="save-edit"]')?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      editingDictionary = { key: null, id: null };
      renderPane(configKey);
    }
  });

  applyDictionaryFilter();
}

async function deleteArchivedDictionaryItem(config, configKey, item, button) {
  const name = dictionaryItemName(config, item);

  if (config.stateKey === 'equipment') {
    const linkedInventories = state.inventories.filter((row) => row.equipmentId === item.id).length;
    const linkedTemplates = TEMPLATE_KIND_ORDER.reduce(
      (sum, kind) => sum + (state.templates[kind] || []).filter((row) => row.equipmentId === item.id).length,
      0
    );
    const linkedEntries = state.entries.filter((row) => row.equipmentId === item.id).length;
    const confirmed = await confirmDialog({
      title: 'Видалити обладнання назавжди?',
      body: `
        <p>Ви збираєтесь остаточно видалити обладнання <strong>«${escapeHtml(name)}»</strong>.</p>
        <div class="dialog-summary">
          <div><span>Інвентарні номери</span><strong>${
            linkedInventories ? `${formatNumber(linkedInventories)} (буде відв’язано)` : 'немає'
          }</strong></div>
          <div><span>Шаблони</span><strong>${
            linkedTemplates ? `${formatNumber(linkedTemplates)} (буде видалено)` : 'немає'
          }</strong></div>
          <div><span>Записи журналу</span><strong>${
            linkedEntries ? `${formatNumber(linkedEntries)} (текст збережеться)` : 'немає'
          }</strong></div>
          <div><span>Відновлення</span><strong>неможливе</strong></div>
        </div>
        <p class="dialog-warning">Прив’язані інвентарні номери перейдуть до неприв’язаних у «Шаблони → Інвентарні номери», а шаблони цього обладнання буде видалено назавжди.</p>
      `,
      confirmLabel: 'Видалити назавжди',
      cancelLabel: 'Залишити',
      danger: true
    });
    if (!confirmed) return;

    button.disabled = true;
    try {
      const { unlinkedInventories } = await deleteEquipmentAndUnlinkInventories(item.id);
      await loadState();
      editingDictionary = { key: null, id: null };
      editingTemplateId = null;
      window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
      toast(
        unlinkedInventories
          ? `Обладнання «${name}» видалено. Відв’язано інвентарних номерів: ${formatNumber(unlinkedInventories)}.`
          : `Обладнання «${name}» видалено назавжди.`,
        'success'
      );
      renderPane(configKey, { keepArchiveOpen: true });
    } catch (error) {
      button.disabled = false;
      toast(error.message || 'Не вдалося видалити обладнання.', 'error');
    }
    return;
  }

  const entryField = config.stateKey === 'locations' ? 'location' : 'serviceType';
  const needle = name.toLocaleLowerCase('uk');
  const usedCount = state.entries.filter(
    (row) => singleLine(row[entryField] ?? '').toLocaleLowerCase('uk') === needle
  ).length;
  const confirmed = await confirmDialog({
    title: `Видалити ${config.singular} назавжди?`,
    body: `
      <p>Ви збираєтесь остаточно видалити значення <strong>«${escapeHtml(name)}»</strong> з довідника «${escapeHtml(config.title)}».</p>
      ${
        usedCount
          ? `<p class="field-hint">Використовується у ${formatNumber(usedCount)} ${pluralize(usedCount, 'записі', 'записах', 'записах')} журналу — текстове значення в них збережеться.</p>`
          : ''
      }
      <p class="dialog-warning">Цю дію не можна скасувати.</p>
    `,
    confirmLabel: 'Видалити назавжди',
    cancelLabel: 'Залишити',
    danger: true
  });
  if (!confirmed) return;

  button.disabled = true;
  try {
    await deleteRecord(config.store, item.id);
    await loadState();
    editingDictionary = { key: null, id: null };
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
    toast('Значення видалено назавжди.', 'success');
    renderPane(configKey, { keepArchiveOpen: true });
  } catch (error) {
    button.disabled = false;
    toast(error.message || 'Не вдалося видалити значення.', 'error');
  }
}

// ---------------------------------------------------------------------------
// Шаблони
// ---------------------------------------------------------------------------

function ensureTemplateEquipment() {
  const all = sortBy(state.equipment, (item) => item.name);
  if (!all.length) return null;
  if (templateEquipmentId && all.some((item) => item.id === templateEquipmentId)) {
    return templateEquipmentId;
  }
  const active = all.find((item) => !item.archived) || all[0];
  templateEquipmentId = active.id;
  return templateEquipmentId;
}

function templateTabConfig(kind) {
  if (kind === 'inventory') {
    return {
      key: 'inventory',
      store: STORES.inventories,
      short: 'Інвентарні номери',
      singular: 'інвентарний номер',
      placeholder: 'Наприклад: 00123',
      maxLength: 300,
      hint: 'Інвентарні номери зберігаються як текст, тому провідні нулі не втрачаються.',
      emptyText: 'Для цього обладнання ще немає інвентарних номерів.',
      addedToast: 'Інвентарний номер додано.',
      savedToast: 'Інвентарний номер збережено. Історичні записи не змінилися.',
      archivedToast: 'Інвентарний номер переміщено в архів.',
      restoredToast: 'Інвентарний номер відновлено.',
      deletedToast: 'Інвентарний номер видалено назавжди.',
      duplicateToast: 'Такий інвентарний номер уже є для цього обладнання.',
      duplicateArchiveToast: 'Такий інвентарний номер уже є в архіві — відновіть його нижче.',
      emptyEditToast: 'Інвентарний номер не може бути порожнім.',
      getItems: (equipmentId, includeArchived) => inventoriesFor(equipmentId, includeArchived),
      getAll: () => state.inventories,
      getText: (item) => singleLine(item.value || item.name),
      makeNew: (equipmentId, text, now) => ({
        id: uid(),
        equipmentId,
        value: text,
        name: text,
        archived: false,
        isDefault: false,
        createdAt: now,
        updatedAt: now
      }),
      withText: (item, text, now) => ({ ...item, value: text, name: text, updatedAt: now })
    };
  }
  const config = TEMPLATE_KINDS[kind];
  return {
    key: kind,
    store: config.store,
    short: config.short,
    singular: config.singular,
    placeholder: 'Текст готового варіанта',
    maxLength: 500,
    hint: '',
    emptyText: 'Для цього обладнання ще немає шаблонів цього типу.',
    addedToast: 'Шаблон додано.',
    savedToast: 'Шаблон збережено. Історичні записи не змінилися.',
    archivedToast: 'Шаблон переміщено в архів.',
    restoredToast: 'Шаблон відновлено.',
    deletedToast: 'Шаблон видалено назавжди.',
    duplicateToast: 'Такий шаблон уже є.',
    duplicateArchiveToast: 'Такий шаблон уже є в архіві — відновіть його нижче.',
    emptyEditToast: 'Текст шаблону не може бути порожнім.',
    getItems: (equipmentId, includeArchived) => templatesFor(kind, equipmentId, includeArchived),
    getAll: () => state.templates[kind] || [],
    getText: (item) => item.text,
    makeNew: (equipmentId, text, now) => ({
      id: uid(),
      equipmentId,
      text,
      archived: false,
      createdAt: now,
      updatedAt: now
    }),
    withText: (item, text, now) => ({ ...item, text, updatedAt: now })
  };
}

function unboundSectionHtml(unbound, equipment = null) {
  if (!unbound.length) return '';
  const hintText = equipment
    ? `<strong>Неприв’язані інвентарні номери (${formatNumber(unbound.length)})</strong> — номери без прив’язки до обладнання (після видалення обладнання або зі старого списку). Прив’яжіть їх до вибраного обладнання або видаліть.`
    : `<strong>Неприв’язані інвентарні номери (${formatNumber(unbound.length)})</strong> — залишилися після видалення обладнання або зі старого списку. Додайте обладнання, щоб прив’язати їх, або видаліть зайві.`;

  return `
    <div class="archive-box">
      <div class="field-hint">${hintText}</div>
      <div class="dictionary-list">
        ${unbound
          .map((item) => {
            const label = singleLine(item.value || item.name);
            return `
              <div class="dictionary-row">
                <div class="dictionary-name">
                  <span>${escapeHtml(label)}</span>
                  ${item.archived ? '<span class="badge badge-muted">архів</span>' : ''}
                </div>
                <div class="dictionary-actions">
                  ${
                    equipment
                      ? `<button type="button" class="btn btn-secondary btn-small" data-unbound-action="assign" data-id="${escapeAttr(item.id)}">
                           Прив’язати до «${escapeHtml(equipment.name)}»
                         </button>`
                      : ''
                  }
                  <button type="button" class="icon-button icon-button-danger" data-unbound-action="delete" data-id="${escapeAttr(item.id)}" title="Видалити" aria-label="Видалити">
                    ${icon('trash')}
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

async function handleUnboundAction(unboundBtn, equipment) {
  const id = unboundBtn.dataset.id;
  const action = unboundBtn.dataset.unboundAction;
  const item = state.inventories.find((row) => row.id === id);
  if (!item || unboundBtn.disabled) return false;
  const label = singleLine(item.value || item.name);

  if (action === 'assign') {
    if (!equipment) return true;
    const duplicate = state.inventories.find(
      (row) =>
        row.id !== id &&
        row.equipmentId === equipment.id &&
        singleLine(row.value || row.name).toLocaleLowerCase('uk') === label.toLocaleLowerCase('uk')
    );
    if (duplicate) {
      toast(`У «${equipment.name}» уже є номер «${label}». Видаліть дубль зі списку неприв’язаних.`, 'warning');
      return true;
    }
    unboundBtn.disabled = true;
    try {
      const updated = { ...item, equipmentId: equipment.id, updatedAt: new Date().toISOString() };
      await putRecord(STORES.inventories, updated);
      await loadState();
      window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
      toast(
        item.archived
          ? `Номер «${label}» прив’язано до «${equipment.name}» (знаходиться в його архіві).`
          : `Номер «${label}» прив’язано до «${equipment.name}».`,
        'success'
      );
      renderPane('templates');
    } catch (error) {
      unboundBtn.disabled = false;
      toast(error.message || 'Не вдалося прив’язати номер.', 'error');
    }
    return true;
  }

  if (action === 'delete') {
    const confirmed = await confirmDialog({
      title: 'Видалити неприв’язаний номер?',
      message: `Номер «${label}» буде остаточно видалено зі списку. Історичні записи не зміняться.`,
      confirmLabel: 'Видалити назавжди',
      cancelLabel: 'Залишити',
      danger: true
    });
    if (!confirmed) return true;
    unboundBtn.disabled = true;
    try {
      await deleteRecord(STORES.inventories, id);
      await loadState();
      window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
      toast('Номер видалено зі списку.', 'success');
      renderPane('templates');
    } catch (error) {
      unboundBtn.disabled = false;
      toast(error.message || 'Не вдалося видалити номер.', 'error');
    }
    return true;
  }

  return false;
}

function renderTemplatesPane(pane, options = {}) {
  const equipmentId = ensureTemplateEquipment();
  if (!equipmentId) {
    const unbound = unboundInventories();
    pane.innerHTML = `
      <section class="card settings-card empty-state">
        <div class="empty-icon">${icon('settings')}</div>
        <h2>Спочатку додайте обладнання</h2>
        <p>Інвентарні номери та шаблони несправностей, робіт, матеріалів і приміток прив’язуються до конкретного обладнання.</p>
        <a class="btn btn-primary" href="#/settings/equipment">${icon('plus')} Перейти до обладнання</a>
      </section>
      ${unbound.length ? `<section class="card settings-card">${unboundSectionHtml(unbound, null)}</section>` : ''}
    `;
    if (unbound.length) {
      pane.addEventListener('click', async (event) => {
        const unboundBtn = event.target.closest('[data-unbound-action]');
        if (unboundBtn) await handleUnboundAction(unboundBtn, null);
      });
    }
    return;
  }
  if (!TEMPLATE_TAB_ORDER.includes(templateKind)) templateKind = 'inventory';
  const equipment = state.equipment.find((item) => item.id === equipmentId);
  const equipmentOptions = sortBy(state.equipment, (item) => item.name)
    .map(
      (item) =>
        `<option value="${escapeAttr(item.id)}" ${item.id === equipmentId ? 'selected' : ''}>${escapeHtml(item.name)}${item.archived ? ' (архів)' : ''}</option>`
    )
    .join('');
  const tab = templateTabConfig(templateKind);
  const allForEquipment = tab.getItems(equipmentId, true);
  const active = allForEquipment.filter((item) => !item.archived);
  const archived = allForEquipment.filter((item) => item.archived);
  const unbound = templateKind === 'inventory' ? unboundInventories() : [];
  const archiveOpenAttr = options.keepArchiveOpen && archived.length ? ' open' : '';

  const tabs = TEMPLATE_TAB_ORDER.map((kind) => {
    const cfg = templateTabConfig(kind);
    const count = cfg.getItems(equipmentId, false).length;
    return `<button type="button" class="tab-button${kind === templateKind ? ' is-active' : ''}" data-template-tab="${kind}">
      ${escapeHtml(cfg.short)} <span class="tab-count">${count}</span>
    </button>`;
  }).join('');

  const unboundHtml = unboundSectionHtml(unbound, equipment);

  pane.innerHTML = `
    <section class="card settings-card" id="templates-pane">
      <div class="settings-section-head">
        <div>
          <h2>Шаблони для обладнання</h2>
          <p>Готові варіанти для полів «Інвентарний», «Опис несправності», «Перелік виконаних робіт», «Матеріали» та «Примітки». Вони прив’язані до обладнання.</p>
        </div>
        <span class="badge ${equipment.archived ? 'badge-muted' : 'badge-success'}">${equipment.archived ? 'обладнання в архіві' : 'активне обладнання'}</span>
      </div>

      <div class="template-equipment-select">
        <label for="template-equipment">Обладнання</label>
        <select class="input" id="template-equipment">${equipmentOptions}</select>
      </div>

      <div class="tabs" role="tablist" aria-label="Тип шаблонів">${tabs}</div>

      <form id="template-add-form" class="add-row">
        <div class="field">
          <label for="template-add-input">Додати ${escapeHtml(tab.singular)}</label>
          <input class="input" type="text" id="template-add-input" maxlength="${tab.maxLength}"
            placeholder="${escapeAttr(tab.placeholder)}" autocomplete="off" aria-label="Додати ${escapeAttr(tab.singular)}">
        </div>
        <button type="submit" class="btn btn-primary">${icon('plus')} Додати</button>
      </form>
      ${tab.hint ? `<p class="field-hint add-row-hint">${escapeHtml(tab.hint)}</p>` : ''}
      <div id="template-alert"></div>

      <div class="list-toolbar">
        <div class="search-field">
          ${icon('search')}
          <input class="input" type="search" id="template-search" placeholder="Пошук у списку…"
            value="${escapeAttr(templateSearch)}" autocomplete="off" aria-label="Пошук у списку">
        </div>
        <span class="field-hint">${active.length} активних · ${archived.length} в архіві</span>
      </div>

      <div class="dictionary-list">
        ${
          active.length
            ? active.map((item) => templateRowHtml(item, tab)).join('')
            : `<div class="empty-inline">${icon('info')} ${escapeHtml(tab.emptyText)}</div>`
        }
      </div>
      <div class="empty-inline" id="template-no-results" hidden>Нічого не знайдено.</div>

      <details class="archive-box" id="template-archive" ${archived.length ? '' : 'hidden'}${archiveOpenAttr}>
        <summary>Архів (${archived.length})</summary>
        <p class="field-hint">Архівні варіанти приховані у формі, але їх можна відновити або видалити назавжди.</p>
        <div class="dictionary-list">
          ${archived.map((item) => templateRowHtml(item, tab)).join('')}
        </div>
      </details>

      ${unboundHtml}
    </section>
  `;

  document.getElementById('template-equipment').addEventListener('change', (event) => {
    templateEquipmentId = event.target.value;
    editingTemplateId = null;
    templateSearch = '';
    renderPane('templates');
  });

  pane.querySelectorAll('[data-template-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      templateKind = button.dataset.templateTab;
      editingTemplateId = null;
      templateSearch = '';
      renderPane('templates');
    });
  });

  const addForm = document.getElementById('template-add-form');
  const addInput = document.getElementById('template-add-input');
  const alertBox = document.getElementById('template-alert');
  addForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = singleLine(addInput.value);
    if (!text) {
      addInput.focus();
      return;
    }
    const items = tab.getAll();
    const duplicate = items.find(
      (item) =>
        item.equipmentId === equipmentId &&
        tab.getText(item).toLocaleLowerCase('uk') === text.toLocaleLowerCase('uk')
    );
    if (duplicate) {
      alertBox.innerHTML = `<div class="alert alert-warning">${icon('alert')}<div>${
        duplicate.archived ? escapeHtml(tab.duplicateArchiveToast) : escapeHtml(tab.duplicateToast)
      }</div></div>`;
      return;
    }
    const button = addForm.querySelector('button[type="submit"]');
    setBusy(button, true, 'Додавання…');
    try {
      const now = new Date().toISOString();
      const item = tab.makeNew(equipmentId, text, now);
      await putRecord(tab.store, item);
      items.push(item);
      toast(tab.addedToast, 'success');
      templateSearch = '';
      renderPane('templates');
    } catch (error) {
      alertBox.innerHTML = `<div class="alert alert-error">${icon('alert')}<div>${escapeHtml(error.message || 'Не вдалося додати значення.')}</div></div>`;
    } finally {
      setBusy(button, false);
    }
  });

  const searchInput = document.getElementById('template-search');
  searchInput.addEventListener('input', () => {
    templateSearch = searchInput.value;
    applyTemplateFilter();
  });

  pane.addEventListener('click', async (event) => {
    const unboundBtn = event.target.closest('[data-unbound-action]');
    if (unboundBtn) {
      await handleUnboundAction(unboundBtn, equipment);
      return;
    }

    const button = event.target.closest('[data-template-action]');
    if (!button) return;
    const id = button.dataset.id;
    const action = button.dataset.templateAction;
    const items = tab.getAll();
    const item = items.find((row) => row.id === id);
    if (!item) return;

    if (action === 'edit') {
      editingTemplateId = id;
      renderPane('templates');
      requestAnimationFrame(() => {
        const input = document.querySelector('[data-template-edit-input]');
        input?.focus();
        input?.select();
      });
      return;
    }
    if (action === 'cancel-edit') {
      editingTemplateId = null;
      renderPane('templates');
      return;
    }
    if (action === 'save-edit') {
      const input = document.querySelector('[data-template-edit-input]');
      const text = singleLine(input?.value || '');
      if (!text) {
        toast(tab.emptyEditToast, 'warning');
        input?.focus();
        return;
      }
      const duplicate = items.find(
        (row) =>
          row.id !== id &&
          row.equipmentId === equipmentId &&
          tab.getText(row).toLocaleLowerCase('uk') === text.toLocaleLowerCase('uk')
      );
      if (duplicate) {
        toast(tab.duplicateToast, 'warning');
        input?.focus();
        return;
      }
      setBusy(button, true, '…');
      try {
        const updated = tab.withText(item, text, new Date().toISOString());
        await putRecord(tab.store, updated);
        const index = items.findIndex((row) => row.id === id);
        if (index >= 0) items[index] = updated;
        editingTemplateId = null;
        toast(tab.savedToast, 'success');
        renderPane('templates');
      } catch (error) {
        toast(error.message || 'Не вдалося зберегти зміни.', 'error');
      } finally {
        setBusy(button, false);
      }
      return;
    }
    if (action === 'archive') {
      try {
        const updated = { ...item, archived: true, updatedAt: new Date().toISOString() };
        await putRecord(tab.store, updated);
        const index = items.findIndex((row) => row.id === id);
        if (index >= 0) items[index] = updated;
        toast(tab.archivedToast, 'success');
        renderPane('templates');
      } catch (error) {
        toast(error.message || 'Не вдалося архівувати значення.', 'error');
      }
      return;
    }
    if (action === 'restore') {
      try {
        const updated = { ...item, archived: false, updatedAt: new Date().toISOString() };
        await putRecord(tab.store, updated);
        const index = items.findIndex((row) => row.id === id);
        if (index >= 0) items[index] = updated;
        toast(tab.restoredToast, 'success');
        renderPane('templates', { keepArchiveOpen: true });
      } catch (error) {
        toast(error.message || 'Не вдалося відновити значення.', 'error');
      }
      return;
    }
    if (action === 'delete') {
      if (!item.archived || button.disabled) return;
      const text = tab.getText(item);
      const isInventory = tab.key === 'inventory';
      const confirmed = await confirmDialog({
        title: isInventory ? 'Видалити інвентарний номер назавжди?' : 'Видалити шаблон назавжди?',
        body: `
          <p>${
            isInventory ? 'Інвентарний номер' : 'Шаблон'
          } <strong>«${escapeHtml(text)}»</strong> буде остаточно видалено зі списку обладнання «${escapeHtml(equipment.name)}».</p>
          <p class="dialog-warning">Цю дію не можна скасувати. У вже створених записах журналу цей текст збережеться.</p>
        `,
        confirmLabel: 'Видалити назавжди',
        cancelLabel: 'Залишити',
        danger: true
      });
      if (!confirmed) return;
      button.disabled = true;
      try {
        await deleteRecord(tab.store, id);
        await loadState();
        editingTemplateId = null;
        window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
        toast(tab.deletedToast, 'success');
        renderPane('templates', { keepArchiveOpen: true });
      } catch (error) {
        button.disabled = false;
        toast(error.message || 'Не вдалося видалити значення.', 'error');
      }
    }
  });

  pane.addEventListener('keydown', (event) => {
    if (!event.target.matches('[data-template-edit-input]')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      pane.querySelector('[data-template-action="save-edit"]')?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      editingTemplateId = null;
      renderPane('templates');
    }
  });

  applyTemplateFilter();
}

function templateRowHtml(item, tab) {
  const isEditing = editingTemplateId === item.id;
  const text = tab.getText(item);
  return `
    <div class="dictionary-row${item.archived ? ' is-archived' : ''}" data-template-name="${escapeAttr(text.toLocaleLowerCase('uk'))}">
      ${
        isEditing
          ? `<input class="input dictionary-edit-input" data-template-edit-input data-id="${escapeAttr(item.id)}"
              maxlength="${tab.maxLength}" value="${escapeAttr(text)}" aria-label="Нове значення">`
          : `<div class="dictionary-name"><span>${escapeHtml(text)}</span>${item.archived ? '<span class="badge badge-muted">архів</span>' : ''}</div>`
      }
      <div class="dictionary-actions">
        ${
          isEditing
            ? `<button type="button" class="icon-button icon-button-success" data-template-action="save-edit" data-id="${escapeAttr(item.id)}" title="Зберегти" aria-label="Зберегти">${icon('check')}</button>
               <button type="button" class="icon-button" data-template-action="cancel-edit" title="Скасувати" aria-label="Скасувати">${icon('close')}</button>`
            : item.archived
              ? `<button type="button" class="icon-button" data-template-action="restore" data-id="${escapeAttr(item.id)}" title="Відновити" aria-label="Відновити">${icon('restore')}</button>
                 <button type="button" class="icon-button icon-button-danger" data-template-action="delete" data-id="${escapeAttr(item.id)}" title="Видалити назавжди" aria-label="Видалити назавжди">${icon('trash')}</button>`
              : `<button type="button" class="icon-button" data-template-action="edit" data-id="${escapeAttr(item.id)}" title="Редагувати" aria-label="Редагувати">${icon('edit')}</button>
                 <button type="button" class="icon-button icon-button-danger" data-template-action="archive" data-id="${escapeAttr(item.id)}" title="Архівувати" aria-label="Архівувати">${icon('archive')}</button>`
        }
      </div>
    </div>
  `;
}

function applyTemplateFilter() {
  const needle = singleLine(templateSearch).toLocaleLowerCase('uk');
  const rows = [...document.querySelectorAll('#settings-pane [data-template-name]')];
  let visible = 0;
  for (const row of rows) {
    const matches = !needle || row.dataset.templateName.includes(needle);
    row.hidden = !matches;
    if (matches) visible += 1;
  }
  const empty = document.getElementById('template-no-results');
  if (empty) empty.hidden = visible > 0;
  const archive = document.getElementById('template-archive');
  if (archive && needle) {
    const archivedVisible = [...archive.querySelectorAll('[data-template-name]')].some((row) => !row.hidden);
    if (archivedVisible) archive.open = true;
  }
}

// ---------------------------------------------------------------------------
// Сховище
// ---------------------------------------------------------------------------

function renderStoragePane(pane) {
  pane.innerHTML = `
    <section class="card settings-card">
      <div class="settings-section-head">
        <div>
          <h2>Локальне сховище</h2>
          <p>Журнал зберігається в IndexedDB цього браузера. Дані не надсилаються в інтернет.</p>
        </div>
        <button type="button" class="btn btn-secondary btn-small" id="storage-refresh">Оновити</button>
      </div>
      <div id="storage-content"><div class="empty-inline">Перевірка сховища…</div></div>
    </section>
  `;
  document.getElementById('storage-refresh').addEventListener('click', () => loadStorageContent());
  loadStorageContent();
}

async function loadStorageContent() {
  const content = document.getElementById('storage-content');
  if (!content) return;
  content.innerHTML = '<div class="empty-inline">Перевірка сховища…</div>';
  const status = await getStorageStatus();
  const usagePercent =
    status.quota && status.usage !== null ? Math.min(100, (status.usage / status.quota) * 100) : null;
  const lastBackup = state.meta.lastBackupAt;
  const days = daysSince(lastBackup);
  const backupTone = !lastBackup || (days !== null && days >= BACKUP_REMINDER_DAYS) ? 'warning' : 'success';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
  const swActive = Boolean(navigator.serviceWorker?.controller);

  content.innerHTML = `
    <div class="storage-grid">
      <div class="storage-card">
        <div class="storage-card-head">${icon('backup')}<span>IndexedDB</span></div>
        <strong class="storage-value ${status.supported ? 'text-success' : 'text-error'}">${status.supported ? 'Працює' : 'Недоступно'}</strong>
        <span class="field-hint">Схема бази: версія ${DB_VERSION}</span>
      </div>
      <div class="storage-card">
        <div class="storage-card-head">${icon('save')}<span>Постійне сховище</span></div>
        <strong class="storage-value ${status.persisted ? 'text-success' : 'text-warning'}">${
          status.persisted ? 'Надано' : status.persistSupported ? 'Не надано' : 'Не підтримується'
        }</strong>
        <span class="field-hint">${
          status.persisted
            ? 'Браузер не повинен автоматично очищати дані.'
            : 'Без постійного сховища браузер може очистити дані при нестачі місця.'
        }</span>
        ${
          !status.persisted && status.persistSupported
            ? '<button type="button" class="btn btn-secondary btn-small" id="request-persist">Запросити постійне збереження</button>'
            : ''
        }
      </div>
      <div class="storage-card">
        <div class="storage-card-head">${icon('journal')}<span>Використано місця</span></div>
        <strong class="storage-value">${status.usage !== null ? formatBytes(status.usage) : '—'}</strong>
        <span class="field-hint">${
          status.quota !== null ? `з ${formatBytes(status.quota)} доступних` : 'Браузер не повідомляє обсяг'
        }</span>
        ${
          usagePercent !== null
            ? `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${usagePercent.toFixed(1)}">
                 <span style="width:${usagePercent.toFixed(2)}%"></span>
               </div>`
            : ''
        }
      </div>
      <div class="storage-card">
        <div class="storage-card-head">${icon('backup')}<span>Резервна копія</span></div>
        <strong class="storage-value text-${backupTone}">${lastBackup ? escapeHtml(formatDateTime(lastBackup)) : 'Ще не створювалася'}</strong>
        <span class="field-hint">${
          lastBackup
            ? `${days !== null ? `${formatNumber(days)} ${pluralize(days, 'день', 'дні', 'днів')} тому` : ''}`
            : 'Створіть першу копію, щоб захистити дані.'
        }</span>
        <a class="link-small" href="#/backup">Перейти до резервного копіювання →</a>
      </div>
    </div>

    <div class="storage-meta">
      <span><strong>Версія програми:</strong> ${escapeHtml(APP_VERSION)}</span>
      <span><strong>Режим:</strong> ${standalone ? 'встановлений PWA' : 'вкладка браузера'}</span>
      <span><strong>Офлайн-кеш:</strong> ${swActive ? 'активний' : 'ще не активний'}</span>
    </div>

    <div class="alert alert-warning">
      ${icon('alert')}
      <div><strong>Не очищайте дані сайту в браузері.</strong> Команда «Очистити дані сайтів» у Chrome або Edge видалить локальну базу журналу. Для відновлення знадобиться резервна копія.</div>
    </div>

    <div class="storage-danger-row">
      <div>
        <strong>Очищення бази даних</strong>
        <p class="field-hint">Видаляє всі записи, довідники, шаблони та налаштування лише для адреси <code>${escapeHtml(location.origin || location.href)}</code> (база <code>${escapeHtml(DB_NAME)}</code>).</p>
      </div>
      <button type="button" class="btn btn-danger" id="storage-clear-db">${icon('trash')} Очистити базу даних</button>
    </div>

    <div class="storage-danger-row">
      <div>
        <strong>Очистити дані браузера для цієї сторінки</strong>
        <p class="field-hint">Повністю обнуляє сховище для адреси <code>${escapeHtml(location.origin || location.href)}</code> (IndexedDB, localStorage, кеш PWA) і перезапускає програму, як при першому вході.</p>
      </div>
      <button type="button" class="btn btn-danger" id="storage-reset-browser">${icon('trash')} Очистити дані браузера</button>
    </div>
  `;

  document.getElementById('storage-clear-db')?.addEventListener('click', (event) => {
    confirmAndClearDatabase({
      button: event.currentTarget,
      onCleared: () => loadStorageContent()
    });
  });

  document.getElementById('storage-reset-browser')?.addEventListener('click', (event) => {
    confirmAndResetBrowserData({
      button: event.currentTarget
    });
  });

  document.getElementById('request-persist')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true, 'Запит…');
    const result = await requestPersistentStorage();
    setBusy(button, false);
    if (result.persisted) {
      toast('Постійне сховище надано. Браузер не повинен очищати дані автоматично.', 'success');
    } else if (!result.supported) {
      toast('Цей браузер не підтримує постійне сховище.', 'warning');
    } else {
      toast('Браузер не надав постійне сховище. Робіть резервні копії.', 'warning');
    }
    window.dispatchEvent(new CustomEvent('workjournal:storage-changed'));
    loadStorageContent();
  });
}
