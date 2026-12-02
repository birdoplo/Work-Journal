// Журнал записів: фільтри, перегляд усіх 14 стовпчиків, редагування,
// дублювання та видалення з підтвердженням.

import { STORES } from './constants.js';
import { deleteRecord } from './db.js';
import { state, loadState } from './state.js';
import {
  buildSequenceMap,
  compareText,
  displayDate,
  escapeAttr,
  escapeHtml,
  formatDuration,
  formatNumber,
  joinList,
  pluralize,
  singleLine,
  todayISO,
  weekdayName,
  debounce,
  entryCreatedSort
} from './util.js';
import { confirmDialog, icon, toast } from './ui.js';

const filters = {
  date: '',
  equipment: '',
  inventory: ''
};

function filteredEntries() {
  const equipmentNeedle = filters.equipment.trim().toLocaleLowerCase('uk');
  const inventoryNeedle = filters.inventory.trim().toLocaleLowerCase('uk');
  return state.entries.filter((entry) => {
    if (filters.date && entry.repairDate !== filters.date) return false;
    if (equipmentNeedle) {
      const name = singleLine(entry.equipmentName ?? '').toLocaleLowerCase('uk');
      if (!name.includes(equipmentNeedle)) return false;
    }
    if (inventoryNeedle) {
      const inventory = singleLine(entry.inventory ?? '').toLocaleLowerCase('uk');
      if (!inventory.includes(inventoryNeedle)) return false;
    }
    return true;
  });
}

function sortForJournal(entries) {
  return [...entries].sort((a, b) => {
    const byDate = String(b.repairDate ?? '').localeCompare(String(a.repairDate ?? ''));
    if (byDate !== 0) return byDate;
    return entryCreatedSort(a, b);
  });
}

function groupedByDate(entries) {
  const map = new Map();
  for (const entry of entries) {
    const key = entry.repairDate || '';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  }
  for (const list of map.values()) list.sort(entryCreatedSort);
  return [...map.entries()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
}

function cell(value, className = '') {
  const text = singleLine(value);
  if (!text) return `<td class="${className}"><span class="cell-empty">—</span></td>`;
  return `<td class="${className}" title="${escapeAttr(text)}">${escapeHtml(text)}</td>`;
}

function renderRow(entry, sequence, columns) {
  const faults = joinList(entry.faults, entry.faultCustom);
  const works = joinList(entry.works, entry.workCustom);
  const materials = joinList(entry.materials, entry.materialCustom);
  const notes = joinList(entry.notes, entry.noteCustom);
  const equipment = singleLine(entry.equipmentName ?? '');

  return `
    <tr data-entry-id="${escapeAttr(entry.id)}">
      <td class="cell-seq">${sequence}</td>
      <td class="cell-date">${escapeHtml(displayDate(entry.brokenDate) || '—')}</td>
      <td class="cell-date">${escapeHtml(displayDate(entry.repairDate) || '—')}</td>
      ${cell(equipment, 'cell-equipment')}
      ${cell(entry.inventory, 'cell-inventory')}
      ${cell(entry.location)}
      ${cell(entry.serviceType)}
      ${cell(faults, 'cell-long')}
      ${cell(works, 'cell-long')}
      ${cell(materials, 'cell-long')}
      ${cell(entry.responsible)}
      ${cell(notes, 'cell-long')}
      <td class="cell-duration">${formatDuration(entry.downtimeSec)}</td>
      <td class="cell-duration">${formatDuration(entry.workTimeSec)}</td>
      <td class="cell-actions">
        <div class="row-actions">
          <button type="button" class="icon-button" data-action="edit" data-id="${escapeAttr(entry.id)}"
            title="Редагувати" aria-label="Редагувати запис">${icon('edit')}</button>
          <button type="button" class="icon-button" data-action="copy" data-id="${escapeAttr(entry.id)}"
            title="Дублювати" aria-label="Дублювати запис">${icon('copy')}</button>
          <button type="button" class="icon-button icon-button-danger" data-action="delete" data-id="${escapeAttr(entry.id)}"
            title="Видалити" aria-label="Видалити запис">${icon('trash')}</button>
        </div>
      </td>
    </tr>
  `;
}

function renderResults(container) {
  const results = document.getElementById('journal-results');
  if (!results) return;
  const entries = sortForJournal(filteredEntries());
  const sequenceMap = buildSequenceMap(state.entries);
  const totalDowntime = entries.reduce((sum, entry) => sum + (Number(entry.downtimeSec) || 0), 0);
  const totalWork = entries.reduce((sum, entry) => sum + (Number(entry.workTimeSec) || 0), 0);

  const summary = document.getElementById('journal-summary');
  if (summary) {
    summary.innerHTML = `
      <span class="summary-chip"><strong>${formatNumber(entries.length)}</strong> ${pluralize(entries.length, 'запис', 'записи', 'записів')}</span>
      <span class="summary-chip">Простій: <strong>${formatDuration(totalDowntime)}</strong></span>
      <span class="summary-chip">Час ремонту: <strong>${formatDuration(totalWork)}</strong></span>
    `;
  }

  if (!entries.length) {
    const hasFilters = filters.date || filters.equipment.trim() || filters.inventory.trim();
    results.innerHTML = `
      <div class="card empty-state">
        <div class="empty-icon">${icon('journal')}</div>
        <h2>${hasFilters ? 'Нічого не знайдено' : 'Журнал ще порожній'}</h2>
        <p>${
          hasFilters
            ? 'Спробуйте змінити дату або пошукові запити.'
            : 'Створіть перший запис — він з’явиться тут і буде доступний для експорту в Excel.'
        }</p>
        <div class="empty-actions">
          ${hasFilters ? '<button type="button" class="btn btn-secondary" id="journal-empty-reset">Скинути фільтри</button>' : ''}
          <a class="btn btn-primary" href="#/new">${icon('plus')} Новий запис</a>
        </div>
      </div>
    `;
    document.getElementById('journal-empty-reset')?.addEventListener('click', () => {
      filters.date = '';
      filters.equipment = '';
      filters.inventory = '';
      renderJournal(container);
    });
    return;
  }

  results.innerHTML = groupedByDate(entries)
    .map(([date, dayEntries]) => {
      const downtime = dayEntries.reduce((sum, entry) => sum + (Number(entry.downtimeSec) || 0), 0);
      const workTime = dayEntries.reduce((sum, entry) => sum + (Number(entry.workTimeSec) || 0), 0);
      const count = dayEntries.length;
      const rows = dayEntries.map((entry) => renderRow(entry, sequenceMap.get(entry.id) || 1)).join('');
      const headers = state.columns
        .map((label) => `<th scope="col">${escapeHtml(label)}</th>`)
        .join('');
      return `
        <section class="card day-group">
          <div class="day-head">
            <div>
              <h2 class="day-title">${escapeHtml(displayDate(date) || 'Без дати')}</h2>
              <span class="day-weekday">${escapeHtml(weekdayName(date))}</span>
            </div>
            <div class="day-meta">
              <span>${formatNumber(count)} ${pluralize(count, 'запис', 'записи', 'записів')}</span>
              <span>Простій: ${formatDuration(downtime)}</span>
              <span>Час: ${formatDuration(workTime)}</span>
            </div>
          </div>
          <p class="scroll-hint">Таблицю можна прокручувати вбік →</p>
          <div class="table-scroll">
            <table class="journal-table">
              <thead><tr>${headers}<th scope="col" class="th-actions">Дії</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </section>
      `;
    })
    .join('');
}

async function deleteEntry(id, container) {
  const entry = state.entries.find((row) => row.id === id);
  if (!entry) return;
  const sequence = buildSequenceMap(state.entries).get(id) || 1;
  const confirmed = await confirmDialog({
    title: 'Видалити запис?',
    body: `
      <p>Ви збираєтесь видалити запис <strong>№${sequence}</strong> від ${escapeHtml(displayDate(entry.repairDate))}.</p>
      <div class="dialog-summary">
        <div><span>Обладнання</span><strong>${escapeHtml(entry.equipmentName || '—')}</strong></div>
        <div><span>Інвентарний</span><strong>${escapeHtml(entry.inventory || '—')}</strong></div>
      </div>
      <p class="dialog-warning">Цю дію не можна скасувати. Нумерація записів цього дня буде перерахована.</p>
    `,
    confirmLabel: 'Видалити запис',
    cancelLabel: 'Залишити',
    danger: true
  });
  if (!confirmed) return;

  try {
    await deleteRecord(STORES.entries, id);
    await loadState();
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
    toast('Запис видалено. Нумерацію дня перераховано.', 'success');
    renderJournal(container);
  } catch (error) {
    toast(error.message || 'Не вдалося видалити запис.', 'error');
  }
}

export function renderJournal(container) {
  container.innerHTML = `
    <div class="page-head">
      <div>
        <div class="eyebrow">Усі записи</div>
        <h1>Журнал записів</h1>
        <p class="page-subtitle">Фільтруйте за датою, обладнанням або інвентарним номером. Нумерація всередині кожного дня послідовна.</p>
      </div>
      <a class="btn btn-primary" href="#/new">${icon('plus')} Новий запис</a>
    </div>

    <section class="card filter-card">
      <div class="filter-grid">
        <div class="field">
          <label for="journal-date">Дата ремонту</label>
          <input class="input" type="date" id="journal-date" value="${escapeAttr(filters.date)}">
        </div>
        <div class="field">
          <label for="journal-equipment">Пошук за обладнанням</label>
          <input class="input" type="search" id="journal-equipment" value="${escapeAttr(filters.equipment)}"
            placeholder="Наприклад: ST3" autocomplete="off">
        </div>
        <div class="field">
          <label for="journal-inventory">Пошук за інвентарним</label>
          <input class="input" type="search" id="journal-inventory" value="${escapeAttr(filters.inventory)}"
            placeholder="Наприклад: 00123" autocomplete="off" inputmode="search">
        </div>
      </div>
      <div class="filter-actions">
        <button type="button" class="btn btn-secondary btn-small" id="journal-today">Сьогодні</button>
        <button type="button" class="btn btn-secondary btn-small" id="journal-all-dates">Усі дати</button>
        <button type="button" class="btn btn-ghost btn-small" id="journal-reset">Скинути фільтри</button>
        <div class="summary-chips" id="journal-summary"></div>
      </div>
    </section>

    <div id="journal-results"></div>
  `;

  const dateInput = document.getElementById('journal-date');
  const equipmentInput = document.getElementById('journal-equipment');
  const inventoryInput = document.getElementById('journal-inventory');

  const refresh = () => {
    filters.date = dateInput.value;
    filters.equipment = equipmentInput.value;
    filters.inventory = inventoryInput.value;
    renderResults(container);
  };

  dateInput.addEventListener('change', refresh);
  const debouncedRefresh = debounce(refresh, 220);
  equipmentInput.addEventListener('input', debouncedRefresh);
  inventoryInput.addEventListener('input', debouncedRefresh);

  document.getElementById('journal-today').addEventListener('click', () => {
    filters.date = todayISO();
    dateInput.value = filters.date;
    refresh();
  });
  document.getElementById('journal-all-dates').addEventListener('click', () => {
    filters.date = '';
    dateInput.value = '';
    refresh();
  });
  document.getElementById('journal-reset').addEventListener('click', () => {
    filters.date = '';
    filters.equipment = '';
    filters.inventory = '';
    dateInput.value = '';
    equipmentInput.value = '';
    inventoryInput.value = '';
    refresh();
  });

  const results = document.getElementById('journal-results');
  results.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const id = button.dataset.id;
    const action = button.dataset.action;
    if (action === 'edit') location.hash = `#/edit/${id}`;
    else if (action === 'copy') location.hash = `#/copy/${id}`;
    else if (action === 'delete') deleteEntry(id, container);
  });

  renderResults(container);
}
