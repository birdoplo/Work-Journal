// Експорт у Microsoft Excel: попередній перегляд, вибір записів, TSV, копіювання
// як чистий текст (TSV) для збереження форматування таблиці Excel.

import { state } from './state.js';
import {
  buildSequenceMap,
  buildTsv,
  displayDate,
  downloadText,
  escapeAttr,
  escapeHtml,
  formatDuration,
  formatNumber,
  joinList,
  pluralize,
  singleLine,
  todayISO
} from './util.js';
import { alertDialog, icon, setBusy, toast } from './ui.js';

let exportDate = todayISO();
let exportAllDates = false;
let includeHeaders = false;
let excludedIds = new Set();

function matchingEntries() {
  const entries = state.entries.filter((entry) => {
    if (exportAllDates) return true;
    return entry.repairDate === exportDate;
  });
  return [...entries].sort((a, b) => {
    const byDate = String(a.repairDate ?? '').localeCompare(String(b.repairDate ?? ''));
    if (byDate !== 0) return byDate;
    const byCreated = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
    if (byCreated !== 0) return byCreated;
    return String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });
}

function rowForEntry(entry, sequence) {
  return [
    String(sequence),
    displayDate(entry.brokenDate),
    displayDate(entry.repairDate),
    singleLine(entry.equipmentName ?? ''),
    singleLine(entry.inventory ?? ''),
    singleLine(entry.location ?? ''),
    singleLine(entry.serviceType ?? ''),
    joinList(entry.faults, entry.faultCustom),
    joinList(entry.works, entry.workCustom),
    joinList(entry.materials, entry.materialCustom),
    singleLine(entry.responsible ?? ''),
    joinList(entry.notes, entry.noteCustom),
    formatDuration(entry.downtimeSec),
    formatDuration(entry.workTimeSec)
  ];
}

function buildData() {
  const entries = matchingEntries();
  const visibleIds = new Set(entries.map((entry) => entry.id));
  for (const id of [...excludedIds]) {
    if (!visibleIds.has(id)) excludedIds.delete(id);
  }
  const sequenceMap = buildSequenceMap(state.entries);
  const items = entries.map((entry) => ({
    entry,
    checked: !excludedIds.has(entry.id),
    row: rowForEntry(entry, sequenceMap.get(entry.id) || 1)
  }));
  const selectedRows = items.filter((item) => item.checked).map((item) => item.row);
  return { entries, items, selectedRows, headers: [...state.columns] };
}

function previewHtml(headers, items) {
  if (!items.length) {
    return `
      <div class="empty-state compact">
        <div class="empty-icon">${icon('excel')}</div>
        <h3>За вибраний період записів немає</h3>
        <p>Змініть дату або створіть новий запис.</p>
        <a class="btn btn-secondary" href="#/new">${icon('plus')} Новий запис</a>
      </div>
    `;
  }
  const headerRow = includeHeaders
    ? `<thead><tr><th scope="col" class="export-check-col"><label class="export-check-wrap" title="Обрати або зняти всі записи"><input type="checkbox" id="export-head-check" aria-label="Обрати всі записи"></label></th>${headers.map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join('')}</tr></thead>`
    : '';
  const bodyRows = items
    .map(({ entry, checked, row }) => {
      const entryId = escapeAttr(entry.id);
      const label = escapeAttr(`Обрати запис №${row[0]}${row[3] ? `: ${row[3]}` : ''}`);
      const checkCell = `<td class="export-check-col"><label class="export-check-wrap"><input type="checkbox" class="export-row-check" data-entry-id="${entryId}" aria-label="${label}" ${checked ? 'checked' : ''}></label></td>`;
      const dataCells = row
        .map((value, index) => {
          const cls =
            index === 0
              ? 'cell-seq'
              : index === 1 || index === 2
                ? 'cell-date'
                : index === 12 || index === 13
                  ? 'cell-duration'
                  : '';
          return `<td class="${cls}" title="${escapeAttr(value)}">${escapeHtml(value) || '<span class="cell-empty">—</span>'}</td>`;
        })
        .join('');
      return `<tr class="export-preview-row ${checked ? 'is-selected' : 'is-unselected'}" data-entry-id="${entryId}">${checkCell}${dataCells}</tr>`;
    })
    .join('');
  return `
    <div class="table-scroll preview-scroll">
      <table class="journal-table export-preview-table">
        ${headerRow}
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
  `;
}

async function copyPlainText(plain) {
  // Навмисно пишемо лише text/plain (TSV) без text/html: тоді Ctrl+V у Excel 365
  // не перебиває шрифти/межі/ширини таблиці й не перетворює тривалості на десяткові дроби.
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(plain);
      return true;
    } catch (error) {
      console.warn('Work Journal: Clipboard API недоступний.', error);
    }
  }
  return legacyCopy(plain);
}

function legacyCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);

  // Передаємо вихідний текст через подію copy, щоб зберегти \r\n без нормалізації textarea.
  const onCopy = (event) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  };

  document.addEventListener('copy', onCopy, true);
  let success = false;
  try {
    success = document.execCommand('copy');
  } catch (error) {
    console.warn('Work Journal: резервне копіювання не вдалося.', error);
  }
  document.removeEventListener('copy', onCopy, true);
  textarea.remove();
  return success;
}

async function showManualCopy(text) {
  const wrapper = document.createElement('div');
  const note = document.createElement('p');
  note.textContent =
    'Браузер не дозволив автоматичне копіювання. Текст нижче вже виділений — натисніть Ctrl+C, потім вставте в Excel.';
  const textarea = document.createElement('textarea');
  textarea.className = 'input manual-copy-area';
  textarea.rows = 12;
  textarea.readOnly = true;
  textarea.value = text;
  wrapper.append(note, textarea);
  setTimeout(() => {
    textarea.focus();
    textarea.select();
  }, 50);
  await alertDialog({
    title: 'Скопіюйте вручну',
    body: wrapper,
    confirmLabel: 'Готово'
  });
}

function exportFileName() {
  if (exportAllDates) return 'WorkJournal_all_dates.tsv';
  return `WorkJournal_${exportDate || todayISO()}.tsv`;
}

export function renderExport(container) {
  container.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Excel 365</div>
        <h1>Експорт в Excel</h1>
        <p class="page-subtitle">Один натиск — і готова таблиця в буфері обміну. Порядок 14 колонок завжди однаковий.</p>
      </div>
      <a class="btn btn-secondary" href="#/journal">${icon('list')} До журналу</a>
    </div>

    <section class="card export-controls">
      <div class="field-grid export-grid">
        <div class="field">
          <label for="export-date">Дата ремонту</label>
          <input class="input" type="date" id="export-date" value="${escapeHtml(exportDate)}">
        </div>
        <div class="field checkbox-field">
          <label class="check-line">
            <input type="checkbox" id="export-all-dates" ${exportAllDates ? 'checked' : ''}>
            <span>Усі дати</span>
          </label>
          <label class="check-line">
            <input type="checkbox" id="export-headers" ${includeHeaders ? 'checked' : ''}>
            <span>Додати заголовки</span>
          </label>
        </div>
        <div class="field">
          <span class="field-label">Швидкий вибір</span>
          <div class="filter-actions">
            <button type="button" class="btn btn-secondary btn-small" id="export-today">Сьогодні</button>
            <span class="field-hint" id="export-summary"></span>
          </div>
        </div>
      </div>
      <div class="export-actions">
        <button type="button" class="btn btn-primary btn-large" id="export-copy">
          ${icon('copy')} Скопіювати для Excel
        </button>
        <button type="button" class="btn btn-secondary" id="export-download">
          ${icon('download')} Завантажити TSV
        </button>
      </div>
      <details class="alert alert-info export-guide">
        <summary class="export-guide-summary">
          <span class="export-guide-summary-main">
            ${icon('info')}
            <span><strong>Інструкція для Excel 365 Web:</strong> копіювання TSV і перенесення оформлення</span>
          </span>
          <span class="export-guide-caret" aria-hidden="true">▸</span>
        </summary>
        <div class="export-guide-body">
          <p>Дані копіюються як чистий текст (TSV) без зайвого оформлення: виберіть першу потрібну клітинку вашої таблиці в Excel і натисніть <strong>Ctrl+V</strong>. Для збереження провідних нулів в «Інвентарному» задайте стовпцю формат <strong>Text</strong> до вставлення, а для тривалостей понад 24 год — <strong>[h]:mm:ss</strong>.</p>
          <p class="export-guide-title"><strong>Як перенести лише оформлення в Excel 365 Web (без зміни вмісту клітинок):</strong></p>
          <ol class="export-guide-steps">
            <li>Виділіть клітинку або діапазон, який уже має потрібне оформлення.</li>
            <li>Натисніть <strong>Ctrl+C</strong>.</li>
            <li>Виділіть діапазон, куди потрібно перенести оформлення.</li>
            <li>На вкладці <strong>Home</strong> виберіть <strong>Paste → Paste Special → Paste Formatting</strong>.</li>
          </ol>
          <p class="export-guide-note"><strong>Важливо:</strong> так перенесуться колір заливки, колір і тип шрифту, межі, вирівнювання, числовий формат (дата, валюта, відсотки тощо) та інші параметри форматування. Якщо перенести оформлення на порожні рядки до <strong>Ctrl+V</strong>, підхопляться також формати <strong>Text</strong> і <strong>[h]:mm:ss</strong>.</p>
        </div>
      </details>
    </section>

    <section class="card preview-card">
      <div class="preview-head">
        <div>
          <h2>Попередній перегляд</h2>
          <p class="page-subtitle" id="preview-subtitle"></p>
        </div>
        <div class="preview-head-actions">
          <button type="button" class="btn btn-ghost btn-small" id="export-toggle-all">Зняти все</button>
          <span class="badge badge-info" id="export-selected-badge">0 записів</span>
          <span class="badge badge-info">14 колонок</span>
        </div>
      </div>
      <div id="export-preview"></div>
    </section>
  `;

  const dateInput = document.getElementById('export-date');
  const allDates = document.getElementById('export-all-dates');
  const headersToggle = document.getElementById('export-headers');
  const copyButton = document.getElementById('export-copy');
  const downloadButton = document.getElementById('export-download');
  const toggleAllButton = document.getElementById('export-toggle-all');
  const selectedBadge = document.getElementById('export-selected-badge');
  const preview = document.getElementById('export-preview');

  const syncSelectionUi = (entries = matchingEntries()) => {
    const totalCount = entries.length;
    const selectedCount = entries.filter((entry) => !excludedIds.has(entry.id)).length;
    const allSelected = totalCount > 0 && selectedCount === totalCount;

    preview.querySelectorAll('.export-row-check').forEach((input) => {
      const checked = !excludedIds.has(input.dataset.entryId);
      input.checked = checked;
      const row = input.closest('tr');
      if (row) {
        row.classList.toggle('is-selected', checked);
        row.classList.toggle('is-unselected', !checked);
      }
    });

    const headCheck = document.getElementById('export-head-check');
    if (headCheck) {
      headCheck.checked = allSelected;
      headCheck.indeterminate = selectedCount > 0 && selectedCount < totalCount;
    }

    toggleAllButton.disabled = totalCount === 0;
    toggleAllButton.textContent = allSelected ? 'Зняти все' : 'Обрати все';

    selectedBadge.textContent =
      totalCount === 0
        ? '0 записів'
        : `Обрано ${formatNumber(selectedCount)} з ${formatNumber(totalCount)}`;

    document.getElementById('export-summary').textContent =
      totalCount === 0
        ? '0 записів'
        : selectedCount === totalCount
          ? `${formatNumber(totalCount)} ${pluralize(totalCount, 'запис', 'записи', 'записів')}`
          : `Обрано ${formatNumber(selectedCount)} з ${formatNumber(totalCount)}`;

    const dateLabel = exportAllDates ? 'Усі дати' : displayDate(exportDate);
    document.getElementById('preview-subtitle').textContent =
      `${dateLabel} · обрано ${formatNumber(selectedCount)} з ${formatNumber(totalCount)} ${pluralize(totalCount, 'запис', 'записи', 'записів')} · ${includeHeaders ? 'із заголовками' : 'без заголовків'}`;

    copyButton.disabled = selectedCount === 0;
    downloadButton.disabled = selectedCount === 0;
  };

  const refresh = () => {
    exportDate = dateInput.value || todayISO();
    exportAllDates = allDates.checked;
    includeHeaders = headersToggle.checked;
    dateInput.disabled = exportAllDates;
    const { entries, items, headers } = buildData();
    preview.innerHTML = previewHtml(headers, items);
    syncSelectionUi(entries);
  };

  const setEntrySelected = (id, selected) => {
    if (!id) return;
    if (selected) excludedIds.delete(id);
    else excludedIds.add(id);
    syncSelectionUi();
  };

  const setAllSelected = (selected, entries = matchingEntries()) => {
    if (!entries.length) return;
    if (selected) excludedIds.clear();
    else entries.forEach((entry) => excludedIds.add(entry.id));
    syncSelectionUi(entries);
  };

  const buildSelectedTsv = () => {
    const { selectedRows, headers } = buildData();
    if (!selectedRows.length) return null;
    const tableRows = includeHeaders ? [headers, ...selectedRows] : selectedRows;
    return { count: selectedRows.length, tsv: buildTsv(tableRows) };
  };

  dateInput.addEventListener('change', () => {
    excludedIds.clear();
    refresh();
  });
  allDates.addEventListener('change', () => {
    excludedIds.clear();
    refresh();
  });
  headersToggle.addEventListener('change', refresh);
  document.getElementById('export-today').addEventListener('click', () => {
    exportAllDates = false;
    allDates.checked = false;
    exportDate = todayISO();
    dateInput.value = exportDate;
    excludedIds.clear();
    refresh();
  });

  toggleAllButton.addEventListener('click', () => {
    const entries = matchingEntries();
    const allSelected = entries.length > 0 && entries.every((entry) => !excludedIds.has(entry.id));
    setAllSelected(!allSelected, entries);
  });

  preview.addEventListener('change', (event) => {
    const target = event.target;
    if (target?.tagName !== 'INPUT') return;
    if (target.id === 'export-head-check') {
      setAllSelected(target.checked);
      return;
    }
    if (target.classList?.contains('export-row-check')) {
      setEntrySelected(target.dataset.entryId, target.checked);
    }
  });

  preview.addEventListener('click', (event) => {
    const target = event.target;
    if (target?.closest?.('input, label, a, button')) return;
    if (globalThis.getSelection?.().toString()) return;
    const row = target?.closest?.('tr[data-entry-id]');
    if (!row) return;
    const id = row.dataset.entryId;
    setEntrySelected(id, excludedIds.has(id));
  });

  copyButton.addEventListener('click', async () => {
    const payload = buildSelectedTsv();
    if (!payload) return;
    setBusy(copyButton, true, 'Копіювання…');
    try {
      const copied = await copyPlainText(payload.tsv);
      if (copied) {
        toast(
          `Скопійовано ${formatNumber(payload.count)} ${pluralize(payload.count, 'запис', 'записи', 'записів')}. Можна вставляти в Excel через Ctrl+V`,
          'success',
          { duration: 6000 }
        );
      } else {
        await showManualCopy(payload.tsv);
      }
    } finally {
      setBusy(copyButton, false);
    }
  });

  downloadButton.addEventListener('click', () => {
    const payload = buildSelectedTsv();
    if (!payload) return;
    downloadText(exportFileName(), '\uFEFF' + payload.tsv, 'text/tab-separated-values;charset=utf-8');
    toast(
      `Файл TSV завантажено (${formatNumber(payload.count)} ${pluralize(payload.count, 'запис', 'записи', 'записів')}).`,
      'success'
    );
  });

  refresh();
}
