// Резервне копіювання: повний JSON-експорт, перевірка та безпечне відновлення.

import {
  ALL_STORES,
  APP_VERSION,
  BACKUP_FORMAT,
  BACKUP_REMINDER_DAYS,
  DB_NAME,
  DB_VERSION,
  META_KEYS,
  STORES
} from './constants.js';
import {
  clearDatabase,
  deleteDatabaseCompletely,
  getStorageStatus,
  readEverything,
  replaceStores,
  requestPersistentStorage,
  setMetaValue,
  ensureDefaults
} from './db.js';
import { state, loadState } from './state.js';
import {
  daysSince,
  displayDate,
  downloadText,
  escapeAttr,
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatNumber,
  isValidISODate,
  pluralize,
  singleLine,
  todayISO
} from './util.js';
import { confirmDialog, icon, openDialog, setBusy, toast } from './ui.js';

const BACKUP_SECTIONS = [
  {
    key: 'entries',
    label: 'Записи журналу',
    stores: [STORES.entries],
    countText: (count) => `${formatNumber(count)} ${pluralize(count, 'запис', 'записи', 'записів')}`
  },
  {
    key: 'equipment',
    label: 'Обладнання',
    stores: [STORES.equipment],
    countText: (count) => `${formatNumber(count)} ${pluralize(count, 'одиниця', 'одиниці', 'одиниць')}`
  },
  {
    key: 'inventories',
    label: 'Інвентарні номери',
    stores: [STORES.inventories],
    countText: (count) => `${formatNumber(count)} ${pluralize(count, 'номер', 'номери', 'номерів')}`
  },
  {
    key: 'templates',
    label: 'Шаблони',
    hint: 'несправності, роботи, матеріали, примітки',
    stores: [
      STORES.faultTemplates,
      STORES.workTemplates,
      STORES.materialTemplates,
      STORES.noteTemplates
    ],
    countText: (count) => `${formatNumber(count)} ${pluralize(count, 'шаблон', 'шаблони', 'шаблонів')}`
  },
  {
    key: 'locations',
    label: 'Локації',
    stores: [STORES.locations],
    countText: (count) => `${formatNumber(count)} ${pluralize(count, 'локація', 'локації', 'локацій')}`
  },
  {
    key: 'serviceTypes',
    label: 'Види обслуговування',
    stores: [STORES.serviceTypes],
    countText: (count) => `${formatNumber(count)} ${pluralize(count, 'вид', 'види', 'видів')}`
  },
  {
    key: 'settings',
    label: 'Налаштування',
    hint: 'стовпчики, відповідальний',
    stores: [STORES.settings],
    countText: (count) => (count > 0 ? 'збережено' : 'стандартні')
  }
];

let pendingRestore = null;
let backupSelection = new Set(BACKUP_SECTIONS.map((section) => section.key));
let restoreSelection = new Set();

function sectionRowCount(data, section) {
  return section.stores.reduce((sum, storeName) => sum + (data[storeName]?.length || 0), 0);
}

function stateSectionCount(section) {
  if (section.key === 'entries') return state.entries.length;
  if (section.key === 'equipment') return state.equipment.length;
  if (section.key === 'inventories') return state.inventories.length;
  if (section.key === 'templates') {
    return (
      state.templates.fault.length +
      state.templates.work.length +
      state.templates.material.length +
      state.templates.note.length
    );
  }
  if (section.key === 'locations') return state.locations.length;
  if (section.key === 'serviceTypes') return state.serviceTypes.length;
  if (section.key === 'settings') return Object.keys(state.settings).length;
  return 0;
}

function isSectionInBackup(raw, section) {
  if (Array.isArray(raw.includedSections)) {
    return raw.includedSections.includes(section.key);
  }
  return section.stores.some((storeName) => Array.isArray(raw.data[storeName]));
}

function backupStatus() {
  const last = state.meta.lastBackupAt;
  if (!last) {
    return {
      tone: 'warning',
      title: 'Резервна копія ще не створювалася',
      text: 'Створіть першу копію вже сьогодні. Це єдиний надійний спосіб відновити журнал після очищення даних браузера.'
    };
  }
  const days = daysSince(last);
  if (days === null) {
    return {
      tone: 'warning',
      title: 'Дата останньої копії невідома',
      text: 'Створіть нову резервну копію, щоб мати актуальний файл.'
    };
  }
  if (days >= BACKUP_REMINDER_DAYS) {
    return {
      tone: 'warning',
      title: `Остання копія ${formatNumber(days)} ${pluralize(days, 'день', 'дні', 'днів')} тому`,
      text: `Минуло більше ${BACKUP_REMINDER_DAYS} днів. Рекомендуємо створити нову резервну копію.`
    };
  }
  return {
    tone: 'success',
    title: 'Дані захищені резервною копією',
    text: `Остання копія: ${formatDateTime(last)}.`
  };
}

async function createBackup(options = {}) {
  const full = options.full !== false && !options.sections;
  const selectedKeys = full
    ? BACKUP_SECTIONS.map((section) => section.key)
    : BACKUP_SECTIONS.filter((section) => options.sections.has(section.key)).map((section) => section.key);

  if (!selectedKeys.length) {
    throw new Error('Оберіть хоча б один розділ для резервної копії.');
  }

  const allData = await readEverything();
  const data = {};
  if (full) {
    Object.assign(data, allData);
  } else {
    for (const section of BACKUP_SECTIONS) {
      if (!selectedKeys.includes(section.key)) continue;
      for (const storeName of section.stores) {
        data[storeName] = allData[storeName] || [];
      }
    }
    data[STORES.meta] = allData[STORES.meta] || [];
  }

  const backup = {
    app: 'Work Journal',
    format: BACKUP_FORMAT,
    schemaVersion: DB_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    includedSections: selectedKeys,
    data
  };
  const fileName = `WorkJournal_Backup_${todayISO()}.json`;
  downloadText(fileName, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
  const now = new Date().toISOString();
  try {
    await setMetaValue(META_KEYS.lastBackupAt, now);
    state.meta.lastBackupAt = now;
  } catch (error) {
    if (!options.silent) {
      toast('Копію завантажено, але не вдалося оновити дату останньої копії.', 'warning');
    }
  }
  if (!options.silent) {
    toast(`Резервну копію збережено у файл ${fileName}.`, 'success', { duration: 6000 });
  }
  window.dispatchEvent(new CustomEvent('workjournal:meta-changed'));
  return { fileName, backup };
}

function readFileText(file) {
  if (file.text) return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не вдалося прочитати файл.'));
    reader.readAsText(file, 'utf-8');
  });
}

function validateBackup(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Файл не схожий на резервну копію Work Journal.');
  }
  if (raw.format !== BACKUP_FORMAT) {
    throw new Error('Невідомий формат файлу. Очікується резервна копія Work Journal.');
  }
  const schemaVersion = Number(raw.schemaVersion);
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error('У файлі не вказана або пошкоджена версія схеми.');
  }
  if (schemaVersion > DB_VERSION) {
    throw new Error(
      `Копія створена новішою версією програми (схема ${schemaVersion}). Оновіть Work Journal і спробуйте знову.`
    );
  }
  if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) {
    throw new Error('У файлі відсутній блок даних.');
  }
  if (raw.includedSections != null && !Array.isArray(raw.includedSections)) {
    throw new Error('Пошкоджено список розділів у резервній копії.');
  }
  for (const storeName of ALL_STORES) {
    if (raw.data[storeName] != null && !Array.isArray(raw.data[storeName])) {
      throw new Error(`Пошкоджено розділ «${storeName}» у резервній копії.`);
    }
  }

  const entries = raw.data.entries || [];
  const ids = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') throw new Error('У журналі є пошкоджений запис.');
    if (typeof entry.id !== 'string' || !entry.id) throw new Error('У записі журналу відсутній ідентифікатор.');
    if (ids.has(entry.id)) throw new Error('У резервній копії є записи з однаковими ідентифікаторами.');
    ids.add(entry.id);
    if (!isValidISODate(entry.repairDate) || !isValidISODate(entry.brokenDate)) {
      throw new Error('У журналі є запис із некоректною датою.');
    }
  }

  const dictStores = [STORES.equipment, STORES.inventories, STORES.locations, STORES.serviceTypes];
  for (const storeName of dictStores) {
    const rows = raw.data[storeName] || [];
    const seen = new Set();
    for (const row of rows) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id) {
        throw new Error(`Пошкоджено елемент довідника «${storeName}».`);
      }
      if (seen.has(row.id)) throw new Error(`У довіднику «${storeName}» є однакові ідентифікатори.`);
      seen.add(row.id);
      const value = singleLine(row.name ?? row.value ?? '');
      if (!value) throw new Error(`У довіднику «${storeName}» є елемент без назви.`);
    }
  }

  for (const storeName of [
    STORES.faultTemplates,
    STORES.workTemplates,
    STORES.materialTemplates,
    STORES.noteTemplates
  ]) {
    const rows = raw.data[storeName] || [];
    const seen = new Set();
    for (const row of rows) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id) {
        throw new Error('Пошкоджено елемент шаблонів.');
      }
      if (seen.has(row.id)) throw new Error('У шаблонах є однакові ідентифікатори.');
      seen.add(row.id);
      if (typeof row.equipmentId !== 'string' || !singleLine(row.text)) {
        throw new Error('У шаблонах є елемент без прив’язки до обладнання або без тексту.');
      }
    }
  }

  for (const storeName of [STORES.settings, STORES.meta]) {
    for (const row of raw.data[storeName] || []) {
      if (!row || typeof row !== 'object' || typeof row.key !== 'string') {
        throw new Error('Пошкоджено службові налаштування у резервній копії.');
      }
    }
  }

  const availableSections = new Set(
    BACKUP_SECTIONS.filter((section) => isSectionInBackup(raw, section)).map((section) => section.key)
  );
  const sectionCounts = Object.fromEntries(
    BACKUP_SECTIONS.map((section) => [section.key, sectionRowCount(raw.data, section)])
  );

  return {
    schemaVersion,
    appVersion: raw.appVersion || '—',
    exportedAt: raw.exportedAt || '',
    data: raw.data,
    availableSections,
    sectionCounts
  };
}

function renderSectionCheckboxList(sections, selectedSet, options = {}) {
  const { scope, counts, available = null } = options;
  return sections
    .map((section) => {
      const isAvailable = !available || available.has(section.key);
      const checked = isAvailable && selectedSet.has(section.key);
      const count = counts[section.key] ?? 0;
      const meta = isAvailable ? section.countText(count) : 'немає у файлі';
      return `
        <label class="check-option backup-check-option${checked ? ' is-checked' : ''}${isAvailable ? '' : ' is-disabled'}">
          <input type="checkbox" data-${scope}-section="${escapeAttr(section.key)}"
            ${checked ? 'checked' : ''} ${isAvailable ? '' : 'disabled'}>
          <span class="check-box" aria-hidden="true"></span>
          <span class="check-text backup-check-copy">
            <strong>${escapeHtml(section.label)}</strong>
            ${section.hint ? `<small>${escapeHtml(section.hint)}</small>` : ''}
          </span>
          <span class="backup-check-meta">${escapeHtml(meta)}</span>
        </label>
      `;
    })
    .join('');
}

function updateRestoreControls(availableCount) {
  const button = document.getElementById('restore-confirm');
  if (button) button.disabled = restoreSelection.size === 0;
  const toggle = document.getElementById('restore-toggle-all');
  if (toggle) {
    const allSelected = availableCount > 0 && restoreSelection.size === availableCount;
    toggle.textContent = allSelected ? 'Зняти все' : 'Обрати все';
  }
}

function renderRestorePreview(container) {
  const preview = document.getElementById('restore-preview');
  if (!preview) return;
  if (!pendingRestore) {
    preview.innerHTML = '';
    return;
  }
  const { file, parsed } = pendingRestore;
  const availableCount = parsed.availableSections.size;
  const allSelected = availableCount > 0 && restoreSelection.size === availableCount;
  preview.innerHTML = `
    <div class="restore-preview-card">
      <div class="restore-file">
        <div class="empty-icon small">${icon('backup')}</div>
        <div>
          <strong>${escapeHtml(file.name)}</strong>
          <div class="field-hint">${formatBytes(file.size)} · копія від ${escapeHtml(formatDateTime(parsed.exportedAt) || 'дата не вказана')} · схема ${parsed.schemaVersion} · програма ${escapeHtml(parsed.appVersion)}</div>
        </div>
      </div>

      <div class="backup-select-head">
        <span>Оберіть, що відновити з файлу</span>
        <button type="button" class="btn btn-ghost btn-small" id="restore-toggle-all" ${availableCount ? '' : 'disabled'}>
          ${allSelected ? 'Зняти все' : 'Обрати все'}
        </button>
      </div>
      <div class="backup-check-grid" id="restore-section-list">
        ${renderSectionCheckboxList(BACKUP_SECTIONS, restoreSelection, {
          scope: 'restore',
          counts: parsed.sectionCounts,
          available: parsed.availableSections
        })}
      </div>

      <div class="alert alert-warning">
        ${icon('alert')}
        <div>Вибрані розділи будуть <strong>замінені</strong> даними з цього файлу, а необрані залишаться без змін. Перед заміною програма автоматично завантажить повну резервну копію поточних даних.</div>
      </div>
      <div class="restore-actions">
        <button type="button" class="btn btn-danger" id="restore-confirm" ${restoreSelection.size ? '' : 'disabled'}>Відновити вибране</button>
        <button type="button" class="btn btn-secondary" id="restore-cancel">Скасувати</button>
      </div>
    </div>
  `;

  preview.querySelectorAll('[data-restore-section]').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.dataset.restoreSection;
      if (input.checked) restoreSelection.add(key);
      else restoreSelection.delete(key);
      input.closest('.check-option')?.classList.toggle('is-checked', input.checked);
      updateRestoreControls(availableCount);
    });
  });

  document.getElementById('restore-toggle-all').addEventListener('click', () => {
    const selectAll = restoreSelection.size !== availableCount;
    restoreSelection = selectAll ? new Set(parsed.availableSections) : new Set();
    preview.querySelectorAll('[data-restore-section]').forEach((input) => {
      if (input.disabled) return;
      input.checked = selectAll;
      input.closest('.check-option')?.classList.toggle('is-checked', selectAll);
    });
    updateRestoreControls(availableCount);
  });

  document.getElementById('restore-cancel').addEventListener('click', () => {
    pendingRestore = null;
    restoreSelection = new Set();
    preview.innerHTML = '';
  });
  document.getElementById('restore-confirm').addEventListener('click', (event) => {
    restoreBackup(event.currentTarget);
  });
}

async function restoreBackup(button) {
  if (!pendingRestore) return;
  const { parsed, file } = pendingRestore;
  const selectedSections = BACKUP_SECTIONS.filter(
    (section) => restoreSelection.has(section.key) && parsed.availableSections.has(section.key)
  );
  if (!selectedSections.length) {
    toast('Оберіть хоча б один розділ для відновлення.', 'warning');
    return;
  }

  const selectedNames = selectedSections.map((section) => section.label).join(', ');
  const confirmed = await confirmDialog({
    title: 'Відновити вибрані дані?',
    body: `
      <p>З файлу <strong>${escapeHtml(file.name)}</strong> буде відновлено: <strong>${escapeHtml(selectedNames)}</strong>.</p>
      <p>Необрані розділи залишаться без змін. Перед заміною буде автоматично завантажено повну резервну копію поточних даних.</p>
      <p class="dialog-warning">Продовжуйте лише якщо впевнені у виборі файлу та розділів.</p>
    `,
    confirmLabel: 'Так, відновити',
    cancelLabel: 'Скасувати',
    danger: true
  });
  if (!confirmed) return;

  setBusy(button, true, 'Відновлення…');
  try {
    // Повна захисна копія поточного стану перед заміною.
    await createBackup({ silent: true, full: true });

    const now = new Date().toISOString();
    const targetStores = selectedSections.flatMap((section) => section.stores);
    const restoredData = {};
    for (const storeName of targetStores) {
      restoredData[storeName] = Array.isArray(parsed.data[storeName]) ? parsed.data[storeName] : [];
    }

    const restoringAll = selectedSections.length === BACKUP_SECTIONS.length;
    const baseMeta = restoringAll
      ? Array.isArray(parsed.data.meta)
        ? parsed.data.meta
        : []
      : Object.entries(state.meta).map(([key, value]) => ({ key, value }));

    const metaRows = baseMeta.filter(
      (row) =>
        ![
          META_KEYS.schemaVersion,
          META_KEYS.appVersion,
          META_KEYS.lastRestoreAt,
          META_KEYS.lastBackupAt,
          META_KEYS.firstRunNoticeShown,
          META_KEYS.initialized
        ].includes(row.key)
    );
    metaRows.push(
      { key: META_KEYS.schemaVersion, value: DB_VERSION },
      { key: META_KEYS.appVersion, value: APP_VERSION },
      { key: META_KEYS.lastRestoreAt, value: now },
      { key: META_KEYS.lastBackupAt, value: now },
      { key: META_KEYS.firstRunNoticeShown, value: true },
      { key: META_KEYS.initialized, value: true }
    );
    restoredData[STORES.meta] = metaRows;

    await replaceStores([...targetStores, STORES.meta], restoredData);
    try {
      await ensureDefaults();
    } catch (error) {
      console.warn('Work Journal: доповнення налаштувань після відновлення.', error);
    }
    await loadState();
    pendingRestore = null;
    restoreSelection = new Set();
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
    toast(`Відновлено: ${selectedNames}.`, 'success', { duration: 7000 });
    location.hash = '#/journal';
  } catch (error) {
    toast(error.message || 'Не вдалося відновити дані. Поточна база не змінена.', 'error', { duration: 10000 });
  } finally {
    setBusy(button, false);
  }
}

function handleFile(file, container) {
  if (!file) return;
  const preview = document.getElementById('restore-preview');
  if (preview) preview.innerHTML = '<div class="alert alert-info">Перевірка файлу…</div>';
  readFileText(file)
    .then((text) => {
      let raw;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error('Файл не є коректним JSON. Можливо, він пошкоджений.');
      }
      const parsed = validateBackup(raw);
      pendingRestore = { file, parsed };
      restoreSelection = new Set(parsed.availableSections);
      renderRestorePreview(container);
    })
    .catch((error) => {
      pendingRestore = null;
      restoreSelection = new Set();
      if (preview) {
        preview.innerHTML = `
          <div class="alert alert-error">
            ${icon('alert')}
            <div><strong>Не вдалося перевірити файл.</strong><br>${escapeHtml(error.message)}</div>
          </div>
        `;
      }
    });
}

async function confirmActionWithOptionalBackup({ title, descriptionHtml, confirmLabel, warningText }) {
  const body = document.createElement('div');
  body.innerHTML = `
    ${descriptionHtml}
    <label class="check-option is-checked clear-db-backup-option">
      <input type="checkbox" id="danger-action-backup" checked>
      <span class="check-box" aria-hidden="true"></span>
      <span class="check-text">Завантажити резервну копію перед очищенням</span>
    </label>
    <p class="dialog-warning">${escapeHtml(warningText)}</p>
  `;
  const backupCheckbox = body.querySelector('#danger-action-backup');
  backupCheckbox.addEventListener('change', () => {
    backupCheckbox.closest('.check-option')?.classList.toggle('is-checked', backupCheckbox.checked);
  });

  const confirmed = await openDialog({
    title,
    body,
    confirmLabel,
    cancelLabel: 'Скасувати',
    danger: true
  });
  return { confirmed, withBackup: Boolean(confirmed && backupCheckbox.checked) };
}

export async function confirmAndClearDatabase(options = {}) {
  const origin = location.origin || location.href;
  const { confirmed, withBackup } = await confirmActionWithOptionalBackup({
    title: 'Очистити базу даних?',
    descriptionHtml: `
      <p>Буде видалено всі записи журналу, обладнання, інвентарні номери, локації, шаблони та налаштування для адреси <strong>${escapeHtml(origin)}</strong>.</p>
      <p>Інші адреси (наприклад, інший хост або порт) не зміняться. Після очищення залишаться лише стандартні види обслуговування.</p>
    `,
    confirmLabel: 'Очистити базу',
    warningText: 'Цю дію не можна скасувати без резервної копії.'
  });
  if (!confirmed) return false;

  const button = options.button || null;
  setBusy(button, true, 'Очищення…');
  try {
    if (withBackup) {
      await createBackup({ silent: true, full: true });
    }
    await clearDatabase();
    await ensureDefaults();
    await setMetaValue(META_KEYS.firstRunNoticeShown, true);
    await loadState();
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
    toast('Базу даних очищено.', 'success');
    if (typeof options.onCleared === 'function') options.onCleared();
    return true;
  } catch (error) {
    toast(error.message || 'Не вдалося очистити базу даних.', 'error');
    return false;
  } finally {
    setBusy(button, false);
  }
}

export async function confirmAndResetBrowserData(options = {}) {
  const origin = location.origin || location.href;
  const { confirmed, withBackup } = await confirmActionWithOptionalBackup({
    title: 'Очистити дані браузера для цієї сторінки?',
    descriptionHtml: `
      <p>Для адреси <strong>${escapeHtml(origin)}</strong> буде повністю видалено базу IndexedDB (<code>${escapeHtml(DB_NAME)}</code>), збережені налаштування інтерфейсу (<code>localStorage</code>/<code>sessionStorage</code>), офлайн-кеш та Service Worker.</p>
      <p>Сторінка перезавантажиться у стані першого запуску. Інші адреси (інший хост або порт) не зачіпаються.</p>
    `,
    confirmLabel: 'Скинути все і перезавантажити',
    warningText: 'Усі локальні дані на цій сторінці буде повністю обнулено.'
  });
  if (!confirmed) return false;

  const button = options.button || null;
  setBusy(button, true, 'Скидання…');
  try {
    if (withBackup) {
      await createBackup({ silent: true, full: true });
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    await deleteDatabaseCompletely();
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // Ігноруємо обмеження доступу до Web Storage.
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
    return true;
  } catch (error) {
    toast(error.message || 'Не вдалося повністю очистити дані браузера.', 'error', { duration: 9000 });
    return false;
  } finally {
    setBusy(button, false);
  }
}

function updateBackupControls() {
  const createButton = document.getElementById('create-backup');
  if (createButton) createButton.disabled = backupSelection.size === 0;
  const toggle = document.getElementById('backup-toggle-all');
  if (toggle) {
    toggle.textContent = backupSelection.size === BACKUP_SECTIONS.length ? 'Зняти все' : 'Обрати все';
  }
}

const DATA_SECTIONS = [
  {
    id: 'storage',
    label: 'Сховище',
    icon: 'save',
    subtitle: 'Стан локальної бази IndexedDB, постійного сховища та очищення даних браузера.'
  },
  {
    id: 'backup',
    label: 'Резервні копії',
    icon: 'backup',
    subtitle: 'JSON-файл може містити як усю базу, так і лише вибрані розділи. Дані обробляються локально у браузері.'
  }
];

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
        <a class="link-small" href="#/data/backup">Перейти до резервного копіювання →</a>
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

function renderBackupPane(container) {
  pendingRestore = null;
  restoreSelection = new Set();
  const status = backupStatus();
  const counts = Object.fromEntries(
    BACKUP_SECTIONS.map((section) => [section.key, stateSectionCount(section)])
  );
  const allSelected = backupSelection.size === BACKUP_SECTIONS.length;

  container.innerHTML = `
    <section class="card backup-status-card tone-${status.tone}">
      <div class="backup-status-icon">${icon(status.tone === 'success' ? 'save' : 'alert')}</div>
      <div class="backup-status-body">
        <h2>${escapeHtml(status.title)}</h2>
        <p>${escapeHtml(status.text)}</p>
      </div>
      <button type="button" class="btn btn-primary" id="create-backup" ${backupSelection.size ? '' : 'disabled'}>${icon('download')} Створити копію</button>
    </section>

    <div class="two-column">
      <section class="card">
        <div class="backup-card-head">
          <div>
            <h2>Що входить у копію</h2>
            <p class="page-subtitle">Копія створюється повністю локально у браузері. Оберіть потрібні розділи.</p>
          </div>
          <button type="button" class="btn btn-ghost btn-small" id="backup-toggle-all">
            ${allSelected ? 'Зняти все' : 'Обрати все'}
          </button>
        </div>
        <div class="backup-check-list" id="backup-section-list">
          ${renderSectionCheckboxList(BACKUP_SECTIONS, backupSelection, {
            scope: 'backup',
            counts
          })}
        </div>
        <p class="field-hint backup-meta-hint">Версія схеми та службові метадані включаються автоматично.</p>
      </section>

      <section class="card">
        <h2>Як зберігати копії</h2>
        <ol class="steps-list">
          <li>Позначте потрібні розділи та натисніть «Створити копію» — файл потрапить у папку «Завантаження».</li>
          <li>Перенесіть файл у постійну папку або на зовнішній диск.</li>
          <li>Створюйте нову копію після важливих змін, бажано щотижня.</li>
        </ol>
        <p class="field-hint">Не очищайте дані сайту в браузері: це видалить локальну базу. Резервна копія — єдиний спосіб її відновити.</p>
      </section>
    </div>

    <section class="card restore-card">
      <div class="preview-head">
        <div>
          <h2>Відновлення з файлу</h2>
          <p class="page-subtitle">Після вибору файлу програма покаже його вміст і дозволить обрати, які розділи відновити.</p>
        </div>
        <span class="badge badge-warning">Заміна вибраного</span>
      </div>

      <div class="dropzone" id="restore-dropzone" role="button" tabindex="0" aria-label="Вибрати файл резервної копії">
        <div class="empty-icon">${icon('upload')}</div>
        <strong>Виберіть файл WorkJournal_Backup_….json</strong>
        <span>або перетягніть його сюди</span>
      </div>
      <input type="file" id="restore-file" accept=".json,application/json" hidden>

      <div id="restore-preview"></div>
    </section>
  `;

  container.querySelectorAll('[data-backup-section]').forEach((input) => {
    input.addEventListener('change', () => {
      const key = input.dataset.backupSection;
      if (input.checked) backupSelection.add(key);
      else backupSelection.delete(key);
      input.closest('.check-option')?.classList.toggle('is-checked', input.checked);
      updateBackupControls();
    });
  });

  document.getElementById('backup-toggle-all').addEventListener('click', () => {
    const selectAll = backupSelection.size !== BACKUP_SECTIONS.length;
    backupSelection = selectAll ? new Set(BACKUP_SECTIONS.map((s) => s.key)) : new Set();
    container.querySelectorAll('[data-backup-section]').forEach((input) => {
      input.checked = selectAll;
      input.closest('.check-option')?.classList.toggle('is-checked', selectAll);
    });
    updateBackupControls();
  });

  document.getElementById('create-backup').addEventListener('click', async (event) => {
    if (!backupSelection.size) {
      toast('Оберіть хоча б один розділ для резервної копії.', 'warning');
      return;
    }
    const button = event.currentTarget;
    setBusy(button, true, 'Створення…');
    try {
      await createBackup({ full: false, sections: backupSelection });
      renderBackupPane(container);
    } catch (error) {
      toast(error.message || 'Не вдалося створити резервну копію.', 'error');
    } finally {
      setBusy(button, false);
      updateBackupControls();
    }
  });

  const fileInput = document.getElementById('restore-file');
  const dropzone = document.getElementById('restore-dropzone');

  const chooseFile = () => fileInput.click();
  dropzone.addEventListener('click', chooseFile);
  dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooseFile();
    }
  });
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = event.dataTransfer?.files?.[0];
    if (file) handleFile(file, container);
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) handleFile(file, container);
  });
}

export function renderDataSection(container, section = 'storage') {
  const activeSection = DATA_SECTIONS.find((item) => item.id === section) || DATA_SECTIONS[0];
  const nav = DATA_SECTIONS.map(
    (item) => `
      <a class="settings-nav-link${item.id === activeSection.id ? ' is-active' : ''}" href="#/data/${item.id}">
        ${icon(item.icon)}<span>${escapeHtml(item.label)}</span>
      </a>`
  ).join('');

  container.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Керування даними</div>
        <h1>${escapeHtml(activeSection.label)}</h1>
        <p class="page-subtitle">${escapeHtml(activeSection.subtitle)}</p>
      </div>
    </div>
    <div class="settings-layout">
      <nav class="settings-nav" aria-label="Розділи керування даними">${nav}</nav>
      <div class="settings-pane" id="data-pane"></div>
    </div>
  `;

  const pane = document.getElementById('data-pane');
  if (!pane) return;
  if (activeSection.id === 'backup') renderBackupPane(pane);
  else renderStoragePane(pane);
}

export function renderBackup(container) {
  renderDataSection(container, 'backup');
}
