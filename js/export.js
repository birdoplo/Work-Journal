// Експорт у Microsoft Excel: попередній перегляд, TSV, копіювання
// з форматованим HTML-вмістом для збереження нулів і тривалостей.

import { COLUMNS } from './constants.js';
import { state } from './state.js';
import {
  buildSequenceMap,
  buildTsv,
  displayDate,
  downloadText,
  escapeHtml,
  formatDuration,
  formatNumber,
  joinList,
  pluralize,
  singleLine,
  todayISO,
  compareText
} from './util.js';
import { alertDialog, icon, setBusy, toast } from './ui.js';

let exportDate = todayISO();
let exportAllDates = false;
let includeHeaders = false;

function selectedEntries() {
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
  const entries = selectedEntries();
  const sequenceMap = buildSequenceMap(state.entries);
  const rows = entries.map((entry) => rowForEntry(entry, sequenceMap.get(entry.id) || 1));
  return { entries, rows, headers: [...state.columns] };
}

function previewHtml(headers, rows) {
  if (!rows.length) {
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
    ? `<thead><tr>${headers.map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join('')}</tr></thead>`
    : '';
  const bodyRows = rows
    .map(
      (row) =>
        `<tr>${row
          .map((value, index) => {
            const cls =
              index === 0
                ? 'cell-seq'
                : index === 1 || index === 2
                  ? 'cell-date'
                  : index === 12 || index === 13
                    ? 'cell-duration'
                    : '';
            return `<td class="${cls}" title="${escapeHtml(value)}">${escapeHtml(value) || '<span class="cell-empty">—</span>'}</td>`;
          })
          .join('')}</tr>`
    )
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

function escapeExcelHtml(value) {
  return escapeHtml(value).replace(/[^\x00-\x7F]/gu, (character) => `&#${character.codePointAt(0)};`);
}

function buildExcelHtml(headers, rows) {
  const textStyle = 'mso-number-format:"\\@";vertical-align:top;white-space:normal;';
  const headerCells = headers
    .map(
      (label) =>
        `<th style="font-weight:bold;background:#e8eefc;border:1px solid #b9c6e2;padding:4px 6px;text-align:left;">${escapeExcelHtml(label)}</th>`
    )
    .join('');
  const body = rows
    .map((row) => {
      const cells = row
        .map((value, index) => {
          if (index === 0) {
            return `<td style='mso-number-format:"0";text-align:center;'>${escapeExcelHtml(value)}</td>`;
          }
          if (index === 12 || index === 13) {
            const seconds = durationToSeconds(value);
            const days = seconds / 86400;
            const numeric = days === 0 ? '0' : days.toFixed(12);
            return `<td style='mso-number-format:"[h]:mm:ss";'>${numeric}</td>`;
          }
          return `<td style='${textStyle}' x:str>${escapeExcelHtml(value)}</td>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');

  // Excel expects a table fragment in the HTML clipboard flavour, not a full page.
  return `<table style="border-collapse:collapse;">
${includeHeaders ? `<thead><tr>${headerCells}</tr></thead>` : ''}
<tbody>${body}</tbody>
</table>`;
}

function durationToSeconds(value) {
  const match = /^(\d+):(\d{2}):(\d{2})$/.exec(String(value));
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function copyRichText(plain, html) {
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      const item = new ClipboardItem({
        'text/plain': new Blob([plain], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' })
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch (error) {
      console.warn('Work Journal: форматоване копіювання недоступне.', error);
    }
  }
  // Chrome strips unknown CSS such as mso-number-format when it serializes a
  // selected element. A copy-event handler can put the original HTML into the
  // clipboard unchanged, so Excel still receives text and duration formats.
  if (legacyRichCopy(plain, html)) return true;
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

function legacyRichCopy(plain, html) {
  const textarea = document.createElement('textarea');
  textarea.value = plain;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);

  let handled = false;
  const onCopy = (event) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', plain);
    event.clipboardData.setData('text/html', html);
    event.preventDefault();
    handled = true;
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
  return success && handled;
}

function legacyCopy(text) {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  let success = false;
  try {
    success = document.execCommand('copy');
  } catch (error) {
    console.warn('Work Journal: резервне копіювання не вдалося.', error);
  }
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
      <div class="alert alert-info">
        ${icon('info')}
        <div>Після копіювання відкрийте Excel, поставте курсор у клітинку <strong>A1</strong> і натисніть <strong>Ctrl+V</strong>. Тривалості отримають формат <strong>[h]:mm:ss</strong>, а інвентарні номери збережуть провідні нулі.</div>
      </div>
    </section>

    <section class="card preview-card">
      <div class="preview-head">
        <div>
          <h2>Попередній перегляд</h2>
          <p class="page-subtitle" id="preview-subtitle"></p>
        </div>
        <span class="badge badge-info">14 колонок</span>
      </div>
      <div id="export-preview"></div>
    </section>
  `;

  const dateInput = document.getElementById('export-date');
  const allDates = document.getElementById('export-all-dates');
  const headersToggle = document.getElementById('export-headers');
  const copyButton = document.getElementById('export-copy');
  const downloadButton = document.getElementById('export-download');

  const refresh = () => {
    exportDate = dateInput.value || todayISO();
    exportAllDates = allDates.checked;
    includeHeaders = headersToggle.checked;
    dateInput.disabled = exportAllDates;
    const { entries, rows, headers } = buildData();
    const preview = document.getElementById('export-preview');
    preview.innerHTML = previewHtml(headers, rows);

    const count = entries.length;
    document.getElementById('export-summary').textContent =
      `${formatNumber(count)} ${pluralize(count, 'запис', 'записи', 'записів')}`;
    document.getElementById('preview-subtitle').textContent = exportAllDates
      ? `Усі дати · ${count} ${pluralize(count, 'запис', 'записи', 'записів')} · ${includeHeaders ? 'із заголовками' : 'без заголовків'}`
      : `${displayDate(exportDate)} · ${count} ${pluralize(count, 'запис', 'записи', 'записів')} · ${includeHeaders ? 'із заголовками' : 'без заголовків'}`;

    copyButton.disabled = !rows.length;
    downloadButton.disabled = !rows.length;
  };

  dateInput.addEventListener('change', refresh);
  allDates.addEventListener('change', refresh);
  headersToggle.addEventListener('change', refresh);
  document.getElementById('export-today').addEventListener('click', () => {
    exportAllDates = false;
    allDates.checked = false;
    exportDate = todayISO();
    dateInput.value = exportDate;
    refresh();
  });

  copyButton.addEventListener('click', async () => {
    const { rows, headers } = buildData();
    if (!rows.length) return;
    const tableRows = includeHeaders ? [headers, ...rows] : rows;
    const plain = buildTsv(tableRows);
    const html = buildExcelHtml(headers, rows);
    setBusy(copyButton, true, 'Копіювання…');
    try {
      const copied = await copyRichText(plain, html);
      if (copied) {
        toast('Дані скопійовано. Можна вставляти в Excel через Ctrl+V', 'success', { duration: 6000 });
      } else {
        await showManualCopy(plain);
      }
    } finally {
      setBusy(copyButton, false);
    }
  });

  downloadButton.addEventListener('click', () => {
    const { rows, headers } = buildData();
    if (!rows.length) return;
    const tableRows = includeHeaders ? [headers, ...rows] : rows;
    const tsv = '\uFEFF' + buildTsv(tableRows);
    downloadText(exportFileName(), tsv, 'text/tab-separated-values;charset=utf-8');
    toast('Файл TSV завантажено.', 'success');
  });

  refresh();
}
