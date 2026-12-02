// Резервне копіювання: повний JSON-експорт, перевірка та безпечне відновлення.

import {
  ALL_STORES,
  APP_VERSION,
  BACKUP_FORMAT,
  BACKUP_REMINDER_DAYS,
  DB_VERSION,
  META_KEYS,
  STORES
} from './constants.js';
import {
  readEverything,
  replaceEverything,
  setMetaValue,
  ensureDefaults
} from './db.js';
import { state, loadState } from './state.js';
import {
  daysSince,
  displayDate,
  downloadText,
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatNumber,
  isValidISODate,
  pluralize,
  singleLine,
  todayISO
} from './util.js';
import { confirmDialog, icon, setBusy, toast } from './ui.js';

let pendingRestore = null;

function templateCount(data) {
  return (
    (data.faultTemplates?.length || 0) +
    (data.workTemplates?.length || 0) +
    (data.materialTemplates?.length || 0) +
    (data.noteTemplates?.length || 0)
  );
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
  const data = await readEverything();
  const backup = {
    app: 'Work Journal',
    format: BACKUP_FORMAT,
    schemaVersion: DB_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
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

  return {
    schemaVersion,
    appVersion: raw.appVersion || '—',
    exportedAt: raw.exportedAt || '',
    data: raw.data,
    counts: {
      entries: entries.length,
      equipment: (raw.data.equipment || []).length,
      inventories: (raw.data.inventories || []).length,
      locations: (raw.data.locations || []).length,
      serviceTypes: (raw.data.serviceTypes || []).length,
      templates: templateCount(raw.data)
    }
  };
}

function renderRestorePreview(container) {
  const preview = document.getElementById('restore-preview');
  if (!preview) return;
  if (!pendingRestore) {
    preview.innerHTML = '';
    return;
  }
  const { file, parsed } = pendingRestore;
  preview.innerHTML = `
    <div class="restore-preview-card">
      <div class="restore-file">
        <div class="empty-icon small">${icon('backup')}</div>
        <div>
          <strong>${escapeHtml(file.name)}</strong>
          <div class="field-hint">${formatBytes(file.size)} · копія від ${escapeHtml(formatDateTime(parsed.exportedAt) || 'дата не вказана')} · схема ${parsed.schemaVersion} · програма ${escapeHtml(parsed.appVersion)}</div>
        </div>
      </div>
      <div class="restore-counts">
        <div><strong>${formatNumber(parsed.counts.entries)}</strong><span>записів</span></div>
        <div><strong>${formatNumber(parsed.counts.equipment)}</strong><span>обладнання</span></div>
        <div><strong>${formatNumber(parsed.counts.locations)}</strong><span>локацій</span></div>
        <div><strong>${formatNumber(parsed.counts.serviceTypes)}</strong><span>видів робіт</span></div>
        <div><strong>${formatNumber(parsed.counts.templates)}</strong><span>шаблонів</span></div>
      </div>
      <div class="alert alert-warning">
        ${icon('alert')}
        <div>Усі поточні записи, довідники та налаштування буде <strong>замінено</strong> вмістом цього файлу. Перед заміною програма автоматично завантажить резервну копію поточних даних.</div>
      </div>
      <div class="restore-actions">
        <button type="button" class="btn btn-danger" id="restore-confirm">Відновити дані</button>
        <button type="button" class="btn btn-secondary" id="restore-cancel">Скасувати</button>
      </div>
    </div>
  `;

  document.getElementById('restore-cancel').addEventListener('click', () => {
    pendingRestore = null;
    preview.innerHTML = '';
  });
  document.getElementById('restore-confirm').addEventListener('click', (event) => {
    restoreBackup(event.currentTarget);
  });
}

async function restoreBackup(button) {
  if (!pendingRestore) return;
  const { parsed, file } = pendingRestore;
  const confirmed = await confirmDialog({
    title: 'Відновити дані з резервної копії?',
    body: `
      <p>Поточний журнал буде повністю замінено даними з файлу <strong>${escapeHtml(file.name)}</strong>.</p>
      <p>Записів у копії: <strong>${formatNumber(parsed.counts.entries)}</strong>. Перед заміною буде автоматично завантажено копію поточних даних.</p>
      <p class="dialog-warning">Продовжуйте лише якщо впевнені у виборі файлу.</p>
    `,
    confirmLabel: 'Так, відновити',
    cancelLabel: 'Скасувати',
    danger: true
  });
  if (!confirmed) return;

  setBusy(button, true, 'Відновлення…');
  try {
    // Захисна копія поточного стану перед заміною.
    await createBackup({ silent: true });

    const now = new Date().toISOString();
    const restoredData = {};
    for (const storeName of ALL_STORES) {
      restoredData[storeName] = Array.isArray(parsed.data[storeName]) ? parsed.data[storeName] : [];
    }
    const metaRows = restoredData.meta.filter(
      (row) =>
        ![
          META_KEYS.schemaVersion,
          META_KEYS.appVersion,
          META_KEYS.lastRestoreAt,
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
    restoredData.meta = metaRows;

    await replaceEverything(restoredData);
    try {
      await ensureDefaults();
    } catch (error) {
      console.warn('Work Journal: доповнення налаштувань після відновлення.', error);
    }
    await loadState();
    pendingRestore = null;
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
    toast(
      `Дані відновлено: ${formatNumber(parsed.counts.entries)} ${pluralize(parsed.counts.entries, 'запис', 'записи', 'записів')}.`,
      'success',
      { duration: 7000 }
    );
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
      renderRestorePreview(container);
    })
    .catch((error) => {
      pendingRestore = null;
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

export function renderBackup(container) {
  pendingRestore = null;
  const status = backupStatus();
  const counts = {
    entries: state.entries.length,
    equipment: state.equipment.length,
    templates:
      state.templates.fault.length +
      state.templates.work.length +
      state.templates.material.length +
      state.templates.note.length
  };

  container.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Захист даних</div>
        <h1>Резервне копіювання</h1>
        <p class="page-subtitle">Один JSON-файл містить усі записи, довідники, шаблони та налаштування. Зберігайте його на диску або в особистій папці.</p>
      </div>
      <a class="btn btn-secondary" href="#/settings/storage">${icon('settings')} Стан сховища</a>
    </div>

    <section class="card backup-status-card tone-${status.tone}">
      <div class="backup-status-icon">${icon(status.tone === 'success' ? 'save' : 'alert')}</div>
      <div class="backup-status-body">
        <h2>${escapeHtml(status.title)}</h2>
        <p>${escapeHtml(status.text)}</p>
      </div>
      <button type="button" class="btn btn-primary" id="create-backup">${icon('download')} Створити копію</button>
    </section>

    <div class="two-column">
      <section class="card">
        <h2>Що входить у копію</h2>
        <p class="page-subtitle">Копія створюється повністю локально у браузері.</p>
        <ul class="check-list">
          <li>${icon('check')} ${formatNumber(counts.entries)} ${pluralize(counts.entries, 'запис журналу', 'записи журналу', 'записів журналу')}</li>
          <li>${icon('check')} ${formatNumber(counts.equipment)} ${pluralize(counts.equipment, 'одиниця обладнання', 'одиниці обладнання', 'одиниць обладнання')}</li>
          <li>${icon('check')} ${formatNumber(counts.templates)} ${pluralize(counts.templates, 'шаблон', 'шаблони', 'шаблонів')}</li>
          <li>${icon('check')} усі довідники, локації, види робіт і налаштування</li>
          <li>${icon('check')} версія схеми та службові метадані</li>
        </ul>
      </section>

      <section class="card">
        <h2>Як зберігати копії</h2>
        <ol class="steps-list">
          <li>Натисніть «Створити копію» — файл потрапить у папку «Завантаження».</li>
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
          <p class="page-subtitle">Спочатку програма перевірить структуру та покаже, що саме буде відновлено.</p>
        </div>
        <span class="badge badge-warning">Заміна даних</span>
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

  document.getElementById('create-backup').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true, 'Створення…');
    try {
      await createBackup();
      renderBackup(container);
    } catch (error) {
      toast(error.message || 'Не вдалося створити резервну копію.', 'error');
    } finally {
      setBusy(button, false);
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
