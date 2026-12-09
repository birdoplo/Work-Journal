// Форма нового запису та редагування. Усі 14 полів, автозаповнення,
// шаблони, прив'язані до обладнання, і збереження в IndexedDB.

import {
  STORES,
  TEMPLATE_KINDS,
  TEMPLATE_KIND_ORDER
} from './constants.js';
import { putRecord } from './db.js';
import {
  state,
  activeItems,
  defaultItem,
  findEquipment,
  inventoriesFor,
  responsibleName,
  templatesFor,
  loadState
} from './state.js';
import {
  buildSequenceMap,
  cleanMultiline,
  displayDate,
  durationParts,
  escapeAttr,
  escapeHtml,
  formatDuration,
  isValidISODate,
  joinList,
  secondsFromParts,
  singleLine,
  todayISO,
  uid,
  validateDurationParts,
  compareText
} from './util.js';
import {
  createCombobox,
  toast,
  setBusy,
  icon,
  confirmDialog
} from './ui.js';

const SINGLE_FIELDS = {
  inventories: {
    draftKey: 'inventory',
    customKey: 'inventoryCustom',
    comboId: 'inventory-combo',
    inputId: 'inventory-input',
    customId: 'inventory-custom',
    label: 'Інвентарний',
    placeholder: 'Почніть вводити номер…',
    customPlaceholder: 'Інший варіант (власний номер)',
    saveLabel: 'Зберегти номер у довідник'
  },
  locations: {
    draftKey: 'location',
    customKey: 'locationCustom',
    comboId: 'location-combo',
    inputId: 'location-input',
    customId: 'location-custom',
    label: 'Локація',
    placeholder: 'Почніть вводити локацію…',
    customPlaceholder: 'Інший варіант (власна локація)',
    saveLabel: 'Зберегти локацію в довідник'
  },
  serviceTypes: {
    draftKey: 'serviceType',
    customKey: 'serviceTypeCustom',
    comboId: 'serviceType-combo',
    inputId: 'serviceType-input',
    customId: 'serviceType-custom',
    label: 'Вид обслуговування',
    placeholder: 'Почніть вводити вид робіт…',
    customPlaceholder: 'Інший варіант (власний вид)',
    saveLabel: 'Зберегти вид у довідник'
  }
};

let draft = null;
let currentCombos = {};
let currentTemplateOptions = { fault: [], work: [], material: [], note: [] };
let openCustomDisclosures = new Set();
let activeDirty = false;
let beforeUnloadHandler = null;
let lastSavedMessage = '';
let savedMessageToken = 0;
let durationPickerCleanups = [];

export function isEntryFormDirty() {
  return Boolean(draft && activeDirty);
}

function normalizeSelection(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === 'string') {
        const text = singleLine(item);
        return text ? { id: uid(), text } : null;
      }
      if (!item || typeof item !== 'object') return null;
      const text = singleLine(item.text ?? '');
      if (!text) return null;
      return { id: typeof item.id === 'string' && item.id ? item.id : uid(), text };
    })
    .filter(Boolean);
}

function createEmptyDraft() {
  const location = defaultItem('locations');
  const serviceType = defaultItem('serviceTypes');
  return {
    id: null,
    createdAt: null,
    updatedAt: null,
    brokenDate: todayISO(),
    repairDate: todayISO(),
    equipmentId: null,
    equipmentName: '',
    equipmentCustom: '',
    inventory: '',
    inventoryCustom: '',
    location: location?.name || '',
    locationCustom: '',
    serviceType: serviceType?.name || '',
    serviceTypeCustom: '',
    faults: [],
    faultCustom: '',
    works: [],
    workCustom: '',
    materials: [],
    materialCustom: '',
    notes: [],
    noteCustom: '',
    responsible: responsibleName(),
    downtimeSec: 0,
    workTimeSec: 0
  };
}

function draftFromEntry(entry, copy) {
  const base = createEmptyDraft();
  const rawEquipmentId = typeof entry.equipmentId === 'string' && entry.equipmentId ? entry.equipmentId : null;
  const resolvedEquipment = rawEquipmentId ? findEquipment(rawEquipmentId) : null;
  const equipmentName =
    singleLine(entry.equipmentName ?? '') ||
    resolvedEquipment?.name ||
    '';
  const equipmentId = resolvedEquipment ? resolvedEquipment.id : null;
  return {
    ...base,
    id: copy ? null : entry.id || null,
    createdAt: copy ? null : entry.createdAt || null,
    updatedAt: copy ? null : entry.updatedAt || null,
    brokenDate: copy ? todayISO() : entry.brokenDate || todayISO(),
    repairDate: copy ? todayISO() : entry.repairDate || todayISO(),
    equipmentId,
    equipmentName: equipmentId ? equipmentName : '',
    equipmentCustom: !equipmentId && equipmentName ? equipmentName : '',
    inventory: singleLine(entry.inventory ?? ''),
    inventoryCustom: '',
    location: singleLine(entry.location ?? ''),
    locationCustom: '',
    serviceType: singleLine(entry.serviceType ?? ''),
    serviceTypeCustom: '',
    faults: normalizeSelection(entry.faults),
    faultCustom: cleanMultiline(entry.faultCustom ?? ''),
    works: normalizeSelection(entry.works),
    workCustom: cleanMultiline(entry.workCustom ?? ''),
    materials: normalizeSelection(entry.materials),
    materialCustom: cleanMultiline(entry.materialCustom ?? ''),
    notes: normalizeSelection(entry.notes),
    noteCustom: cleanMultiline(entry.noteCustom ?? ''),
    responsible: singleLine(entry.responsible ?? base.responsible),
    downtimeSec: Math.max(0, Math.floor(Number(entry.downtimeSec) || 0)),
    workTimeSec: Math.max(0, Math.floor(Number(entry.workTimeSec) || 0))
  };
}

function entryNumberForDraft() {
  if (!isValidISODate(draft.repairDate)) return null;
  const sameDay = state.entries.filter((entry) => entry.repairDate === draft.repairDate);
  if (draft.id) {
    const list = [
      ...sameDay.filter((entry) => entry.id !== draft.id),
      { id: draft.id, createdAt: draft.createdAt || new Date().toISOString() }
    ].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return list.findIndex((entry) => entry.id === draft.id) + 1;
  }
  return sameDay.length + 1;
}

function setNumberBadge() {
  const numberElement = document.getElementById('entry-number-value');
  const dateElement = document.getElementById('entry-number-date');
  if (!numberElement || !dateElement) return;
  const number = entryNumberForDraft();
  numberElement.textContent = number ? `№${number}` : '—';
  dateElement.textContent = isValidISODate(draft.repairDate)
    ? `за ${displayDate(draft.repairDate)}`
    : 'вкажіть дату ремонту';
}

function updateDateHint(field) {
  const hint = document.getElementById(`${field}-display`);
  if (hint) hint.textContent = isValidISODate(draft[field]) ? displayDate(draft[field]) : 'Оберіть дату';
}

function readDurationParts(kind) {
  const hours = document.querySelector(`[data-duration="${kind}"][data-part="hours"]`);
  const minutes = document.querySelector(`[data-duration="${kind}"][data-part="minutes"]`);
  const seconds = document.querySelector(`[data-duration="${kind}"][data-part="seconds"]`);
  return {
    hours: hours ? Number(hours.value || 0) : 0,
    minutes: minutes ? Number(minutes.value || 0) : 0,
    seconds: seconds ? Number(seconds.value || 0) : 0
  };
}

function updateDurationPreview(kind) {
  const parts = readDurationParts(kind);
  const total = secondsFromParts(parts.hours, parts.minutes, parts.seconds);
  if (kind === 'downtime') draft.downtimeSec = total;
  if (kind === 'workTime') draft.workTimeSec = total;
  const preview = document.getElementById(`${kind}-preview`);
  if (preview) preview.textContent = formatDuration(total);
}

const DURATION_PARTS = ['hours', 'minutes', 'seconds'];
const DURATION_PART_LABELS = {
  hours: 'Години',
  minutes: 'Хвилини',
  seconds: 'Секунди'
};
const DURATION_ITEM_HEIGHT = 30;
const DURATION_LIMITS = { hours: 99, minutes: 59, seconds: 59 };

function durationWheelHtml(label, part) {
  const partLabel = DURATION_PART_LABELS[part];
  return `
    <div class="duration-wheel-col" data-duration-open="${part}" aria-expanded="false">
      <span class="duration-wheel-label">${partLabel}</span>
      <div class="duration-wheel-shell">
        <div class="duration-wheel-band"></div>
        <div class="duration-wheel" data-duration-wheel="${part}"
          aria-label="${escapeAttr(label)}: ${partLabel.toLowerCase()}"></div>
      </div>
    </div>
  `;
}

function initDurationPicker(picker) {
  const kind = picker.dataset.durationPicker;
  const field = picker.closest('[data-duration-field]');
  if (!kind || !field) return;

  const wheels = {};
  const columns = {};
  const grids = {};
  const inputs = {};
  DURATION_PARTS.forEach((part) => {
    wheels[part] = picker.querySelector(`[data-duration-wheel="${part}"]`);
    columns[part] = picker.querySelector(`[data-duration-open="${part}"]`);
    grids[part] = picker.querySelector(`[data-duration-grid="${part}"]`);
    inputs[part] = field.querySelector(
      `input[data-duration="${kind}"][data-part="${part}"]`
    );
  });

  const popover = picker.querySelector('[data-duration-popover]');
  const gridTitle = picker.querySelector('[data-duration-grid-title]');
  if (
    !popover ||
    !DURATION_PARTS.every((part) => wheels[part] && grids[part] && inputs[part])
  ) {
    return;
  }

  const initial = {
    hours: Math.max(0, Math.floor(Number(inputs.hours.value) || 0)),
    minutes: Math.max(0, Math.floor(Number(inputs.minutes.value) || 0)),
    seconds: Math.max(0, Math.floor(Number(inputs.seconds.value) || 0))
  };
  // Нові записи обмежені 0–99 год; наявні більші значення лишаються
  // доступними в колесі (до 999 год), щоб редагування їх не втратило.
  const limits = {
    hours: Math.max(DURATION_LIMITS.hours, Math.min(999, initial.hours)),
    minutes: DURATION_LIMITS.minutes,
    seconds: DURATION_LIMITS.seconds
  };
  const state = {
    hours: Math.min(initial.hours, limits.hours),
    minutes: Math.min(initial.minutes, limits.minutes),
    seconds: Math.min(initial.seconds, limits.seconds)
  };

  function paint() {
    DURATION_PARTS.forEach((part) => {
      wheels[part]?.querySelectorAll('.duration-wheel-item').forEach((item) => {
        item.classList.toggle(
          'is-active',
          Number(item.dataset.index) === state[part]
        );
      });
      grids[part]?.querySelectorAll('.duration-grid-cell').forEach((cell) => {
        const active = Number(cell.dataset.value) === state[part];
        cell.classList.toggle('is-active', active);
        cell.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    });
  }

  function writeInput(part) {
    inputs[part].value = String(state[part]);
  }

  function commit(part) {
    writeInput(part);
    paint();
    updateDurationPreview(kind);
    markDirty();
    clearFormAlert();
  }

  function centerActiveCell(part) {
    const grid = grids[part];
    if (!grid) return;
    const active = grid.querySelector('.duration-grid-cell.is-active');
    if (!active) return;
    const gridRect = grid.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const offset = activeRect.top - gridRect.top;
    grid.scrollTop = Math.max(
      0,
      grid.scrollTop + offset - (grid.clientHeight - activeRect.height) / 2
    );
  }

  function openGrid(part) {
    if (gridTitle) {
      gridTitle.textContent = `${DURATION_PART_LABELS[part]} · 0–${limits[part]}`;
    }
    DURATION_PARTS.forEach((name) => {
      if (grids[name]) grids[name].hidden = name !== part;
      columns[name]?.setAttribute('aria-expanded', name === part ? 'true' : 'false');
    });
    popover.hidden = false;
    centerActiveCell(part);
  }

  function closeGrid() {
    popover.hidden = true;
    DURATION_PARTS.forEach((name) => {
      columns[name]?.setAttribute('aria-expanded', 'false');
    });
  }

  DURATION_PARTS.forEach((part) => {
    const grid = grids[part];
    for (let i = 0; i <= limits[part]; i += 1) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'duration-grid-cell';
      cell.dataset.value = String(i);
      cell.textContent = String(i).padStart(2, '0');
      cell.setAttribute('role', 'option');
      cell.addEventListener('click', () => {
        state[part] = i;
        wheels[part].scrollTo({
          top: (limits[part] + 1 + i) * DURATION_ITEM_HEIGHT
        });
        commit(part);
        closeGrid();
      });
      grid.appendChild(cell);
    }
  });

  DURATION_PARTS.forEach((part) => {
    const wheel = wheels[part];
    const count = limits[part] + 1;
    const top = document.createElement('div');
    top.className = 'duration-wheel-spacer';
    wheel.appendChild(top);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      for (let i = 0; i < count; i += 1) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'duration-wheel-item';
        item.dataset.index = String(i);
        item.textContent = String(i).padStart(2, '0');
        item.addEventListener('click', () => {
          state[part] = i;
          wheel.scrollTo({ top: (count + i) * DURATION_ITEM_HEIGHT });
          commit(part);
          openGrid(part);
        });
        wheel.appendChild(item);
      }
    }
    const bottom = document.createElement('div');
    bottom.className = 'duration-wheel-spacer';
    wheel.appendChild(bottom);

    wheel.scrollTop = (count + state[part]) * DURATION_ITEM_HEIGHT;

    let ticking = false;
    wheel.addEventListener(
      'scroll',
      () => {
        if (ticking) return;
        ticking = true;
        window.requestAnimationFrame(() => {
          ticking = false;
          const raw = Math.round(wheel.scrollTop / DURATION_ITEM_HEIGHT);
          const index = ((raw % count) + count) % count;
          if (raw < count || raw >= count * 2) {
            wheel.scrollTop = (count + index) * DURATION_ITEM_HEIGHT;
          }
          if (state[part] !== index) {
            state[part] = index;
            commit(part);
          }
        });
      },
      { passive: true }
    );

    let lastWheel = 0;
    wheel.addEventListener(
      'wheel',
      (event) => {
        if (!event.deltaY) return;
        event.preventDefault();
        const now = performance.now();
        if (now - lastWheel < 90) return;
        lastWheel = now;
        const step = event.deltaY > 0 ? 1 : -1;
        const raw = Math.round(wheel.scrollTop / DURATION_ITEM_HEIGHT);
        const target = raw + step;
        wheel.scrollTo({ top: target * DURATION_ITEM_HEIGHT, behavior: 'auto' });
        const index = ((target % count) + count) % count;
        if (state[part] !== index) {
          state[part] = index;
          commit(part);
        }
      },
      { passive: false }
    );
  });

  picker.querySelector('[data-duration-grid-close]')?.addEventListener('click', closeGrid);

  const onDocumentClick = (event) => {
    if (!picker.contains(event.target)) closeGrid();
  };
  const onDocumentKeydown = (event) => {
    if (event.key === 'Escape') closeGrid();
  };
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
  durationPickerCleanups.push(() => {
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onDocumentKeydown);
  });

  paint();
}

function initDurationPickers(container) {
  container.querySelectorAll('[data-duration-picker]').forEach(initDurationPicker);
}

function customSaveButton(key) {
  return document.querySelector(`[data-save-custom="${key}"]`);
}

function refreshCustomSaveButton(key) {
  const button = customSaveButton(key);
  if (!button) return;
  const config = key === 'equipment' ? null : SINGLE_FIELDS[key];
  const inputId = key === 'equipment' ? 'equipment-custom' : config.customId;
  const input = document.getElementById(inputId);
  const needsEquipment = key === 'inventories' && !draft.equipmentId;
  button.disabled = needsEquipment || !input || !singleLine(input.value);
}

function inventorySaveHintText() {
  if (!draft.equipmentId) return 'Спочатку виберіть обладнання з довідника.';
  const equipmentName = draft.equipmentName || findEquipment(draft.equipmentId)?.name || '';
  return `Номер буде прив’язаний до обладнання «${equipmentName}».`;
}

function refreshInventorySaveHint() {
  const hint = document.getElementById('inventory-save-hint');
  if (hint) hint.textContent = inventorySaveHintText();
}

function refreshTemplateSaveButton(kind) {
  const button = document.querySelector(`[data-save-template="${kind}"]`);
  if (!button) return;
  const textarea = document.querySelector(`[data-custom-template="${kind}"]`);
  button.disabled = !draft.equipmentId || !textarea || !singleLine(textarea.value);
}

function refreshAllCustomButtons() {
  refreshCustomSaveButton('equipment');
  for (const key of Object.keys(SINGLE_FIELDS)) refreshCustomSaveButton(key);
  for (const kind of TEMPLATE_KIND_ORDER) refreshTemplateSaveButton(kind);
}

function customDisclosureHtml({
  key,
  inputHtml,
  buttonAttr,
  buttonLabel,
  hintHtml = '',
  hintId = '',
  isOpen = false,
  hasValue = false
}) {
  return `
    <details class="custom-disclosure" data-custom-disclosure="${escapeAttr(key)}"${isOpen ? ' open' : ''}>
      <summary class="custom-disclosure-toggle">
        <span class="custom-disclosure-caret" aria-hidden="true">▸</span>
        <span>Інший варіант</span>
        <span class="badge badge-info custom-filled-badge"${hasValue ? '' : ' hidden'}>заповнено</span>
      </summary>
      <div class="custom-disclosure-body">
        ${inputHtml}
        <div class="custom-actions">
          <button type="button" class="btn btn-ghost btn-small" ${buttonAttr}>
            ${icon('plus')} ${escapeHtml(buttonLabel)}
          </button>
          ${hintHtml ? `<span class="field-hint"${hintId ? ` id="${escapeAttr(hintId)}"` : ''}>${hintHtml}</span>` : ''}
        </div>
      </div>
    </details>
  `;
}

function syncCustomDisclosureState(key, hasValue, { close = false } = {}) {
  const details = document.querySelector(`[data-custom-disclosure="${key}"]`);
  if (!details) return;
  const badge = details.querySelector('.custom-filled-badge');
  if (badge) badge.hidden = !hasValue;
  if (close) {
    openCustomDisclosures.delete(key);
    details.open = false;
  }
}

function markDirty() {
  activeDirty = true;
}

function showFormAlert(message) {
  const box = document.getElementById('form-alert');
  if (!box) return;
  box.innerHTML = `<div class="alert alert-error" role="alert">${icon('alert')}<div>${escapeHtml(message)}</div></div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function clearFormAlert() {
  const box = document.getElementById('form-alert');
  if (box) box.innerHTML = '';
}

function renderTemplateGroups() {
  const container = document.getElementById('template-groups');
  if (!container) return;
  const equipmentId = draft.equipmentId;

  container.innerHTML = TEMPLATE_KIND_ORDER.map((kind) => {
    const config = TEMPLATE_KINDS[kind];
    const selected = draft[config.formKey] || [];
    const selectedById = new Map(selected.map((item) => [item.id, item]));
    const active = equipmentId ? templatesFor(kind, equipmentId, false) : [];
    const allById = new Map((state.templates[kind] || []).map((item) => [item.id, item]));
    const options = [];
    const seen = new Set();

    for (const template of active) {
      const stored = selectedById.get(template.id);
      options.push({
        id: template.id,
        text: stored ? stored.text : template.text,
        archived: false,
        missing: false,
        stale: Boolean(stored && stored.text !== template.text)
      });
      seen.add(template.id);
    }
    for (const item of selected) {
      if (!seen.has(item.id)) {
        const storedTemplate = allById.get(item.id);
        options.push({
          id: item.id,
          text: item.text,
          archived: Boolean(storedTemplate?.archived),
          missing: !storedTemplate,
          stale: false
        });
        seen.add(item.id);
      }
    }
    options.sort((a, b) => compareText(a.text, b.text));
    currentTemplateOptions[kind] = options;

    const checkedIds = new Set(selected.map((item) => item.id));
    const checkboxHtml = options
      .map((option, index) => {
        const checked = checkedIds.has(option.id);
        const badges = [
          option.archived ? '<span class="badge badge-muted">архів</span>' : '',
          option.missing ? '<span class="badge badge-muted">у записі</span>' : '',
          option.stale ? '<span class="badge badge-info">текст у записі</span>' : ''
        ].join('');
        return `
          <label class="check-option${checked ? ' is-checked' : ''}">
            <input type="checkbox" data-template-kind="${kind}" data-template-id="${escapeAttr(option.id)}"
              id="tpl-${kind}-${index}" ${checked ? 'checked' : ''}>
            <span class="check-box" aria-hidden="true"></span>
            <span class="check-text">${escapeHtml(option.text)}${badges ? ` ${badges}` : ''}</span>
          </label>
        `;
      })
      .join('');

    let message = '';
    if (!equipmentId) {
      message = '<p class="hint-box">Оберіть обладнання з довідника — після цього з’являться готові варіанти. Власний текст можна додати через «Інший варіант».</p>';
    } else if (!options.length) {
      message = '<p class="hint-box">Для цього обладнання ще немає шаблонів. Додайте їх у налаштуваннях або розгорніть «Інший варіант» нижче.</p>';
    }

    const customValue = draft[config.customKey] || '';
    const hasCustomValue = Boolean(cleanMultiline(customValue));
    const disclosureKey = `template-${kind}`;
    const isDisclosureOpen = hasCustomValue || openCustomDisclosures.has(disclosureKey);

    return `
      <div class="template-block" data-template-block="${kind}">
        <div class="template-head">
          <h3>${escapeHtml(config.title)}</h3>
          <a class="link-small" href="#/settings/templates/${kind}">Керувати шаблонами</a>
        </div>
        ${message}
        ${options.length ? `<div class="check-grid">${checkboxHtml}</div>` : ''}
        ${customDisclosureHtml({
          key: disclosureKey,
          isOpen: isDisclosureOpen,
          hasValue: hasCustomValue,
          inputHtml: `
            <label class="sub-label" for="custom-${kind}">Власний варіант</label>
            <textarea class="input textarea" id="custom-${kind}" rows="2" maxlength="1000"
              data-custom-template="${kind}"
              placeholder="Додатковий текст (необов’язково)">${escapeHtml(customValue)}</textarea>
          `,
          buttonAttr: `data-save-template="${kind}"`,
          buttonLabel: 'Зберегти в довідник',
          hintHtml: equipmentId
            ? `Варіант буде прив’язаний до обладнання «${escapeHtml(draft.equipmentName || findEquipment(equipmentId)?.name || '')}».`
            : 'Спочатку виберіть обладнання з довідника.'
        })}
      </div>
    `;
  }).join('');

  refreshAllCustomButtons();
}

function equipmentOptions() {
  const options = activeItems('equipment').map((item) => ({
    id: item.id,
    label: item.name,
    archived: false
  }));
  if (draft.equipmentId) {
    const existing = options.find((item) => item.id === draft.equipmentId);
    if (existing) {
      if (draft.equipmentName && existing.label !== draft.equipmentName) {
        existing.label = draft.equipmentName;
        existing.hint = 'назву змінено в довіднику';
      }
    } else {
      options.push({
        id: draft.equipmentId,
        label: draft.equipmentName || 'Архівне обладнання',
        archived: true,
        hint: 'у записі'
      });
    }
  }
  return options;
}

function mountEquipmentCombo() {
  const container = document.getElementById('equipment-combo');
  if (!container) return;
  container.innerHTML = '';
  const options = equipmentOptions();
  const combo = createCombobox({
    items: options,
    value: draft.equipmentId,
    valueLabel: draft.equipmentName,
    id: 'equipment-input',
    ariaLabel: 'Найменування обладнання',
    placeholder: 'Почніть вводити назву…',
    emptyText: 'Не вибрано',
    allowClear: true,
    onChange: (item) => {
      const nextId = item?.id || null;
      const changed = nextId !== draft.equipmentId;
      markDirty();
      draft.equipmentId = nextId;
      draft.equipmentName = item?.label || '';
      draft.equipmentCustom = '';
      const custom = document.getElementById('equipment-custom');
      if (custom) custom.value = '';
      if (changed) {
        // Інвентарні номери та шаблони прив'язані до обладнання, тому вибір
        // попереднього обладнання не переноситься на нове.
        draft.inventory = '';
        draft.faults = [];
        draft.works = [];
        draft.materials = [];
        draft.notes = [];
      }
      refreshCustomSaveButton('equipment');
      syncCustomDisclosureState('equipment', false);
      if (changed) {
        mountDictionaryCombo('inventories');
        refreshInventorySaveHint();
        syncCustomDisclosureState('inventories', Boolean(singleLine(draft.inventoryCustom)));
      }
      renderTemplateGroups();
    }
  });
  container.appendChild(combo.root);
  currentCombos.equipment = combo;
}

function dictionaryOptions(stateKey) {
  if (stateKey === 'inventories') {
    return inventoriesFor(draft.equipmentId, false).map((item) => ({
      id: item.id,
      label: singleLine(item.value || item.name),
      archived: false
    }));
  }
  return activeItems(stateKey).map((item) => ({
    id: item.id,
    label: singleLine(item.name),
    archived: false
  }));
}

function mountDictionaryCombo(stateKey) {
  const config = SINGLE_FIELDS[stateKey];
  const container = document.getElementById(config.comboId);
  if (!container) return;
  container.innerHTML = '';
  const text = singleLine(draft[config.draftKey]);
  const options = dictionaryOptions(stateKey);
  let value = options.find((item) => item.label === text)?.id || null;
  if (text && !value) {
    const syntheticId = `stored-${stateKey}`;
    const needle = text.toLocaleLowerCase('uk');
    const isArchived =
      stateKey === 'inventories'
        ? state.inventories.some(
            (item) =>
              item.archived &&
              item.equipmentId === draft.equipmentId &&
              singleLine(item.value || item.name).toLocaleLowerCase('uk') === needle
          )
        : state[stateKey].some(
            (item) => item.archived && singleLine(item.name).toLocaleLowerCase('uk') === needle
          );
    options.push({ id: syntheticId, label: text, archived: isArchived, hint: 'у записі' });
    value = syntheticId;
  }
  const isInventory = stateKey === 'inventories';
  const placeholder = isInventory && !draft.equipmentId ? 'Спочатку виберіть обладнання…' : config.placeholder;
  const emptyListText = isInventory
    ? draft.equipmentId
      ? 'Для цього обладнання ще немає інвентарних номерів'
      : 'Спочатку виберіть обладнання з довідника'
    : 'Нічого не знайдено';
  const combo = createCombobox({
    items: options,
    value,
    valueLabel: text,
    id: config.inputId,
    ariaLabel: config.label,
    placeholder,
    emptyText: 'Не вибрано',
    emptyListText,
    allowClear: true,
    onChange: (item) => {
      markDirty();
      draft[config.draftKey] = item?.label || '';
      draft[config.customKey] = '';
      const custom = document.getElementById(config.customId);
      if (custom) custom.value = '';
      refreshCustomSaveButton(stateKey);
      syncCustomDisclosureState(stateKey, false);
    }
  });
  container.appendChild(combo.root);
  currentCombos[stateKey] = combo;
}

function mountAllCombos() {
  currentCombos = {};
  mountEquipmentCombo();
  for (const stateKey of Object.keys(SINGLE_FIELDS)) mountDictionaryCombo(stateKey);
}

function durationFieldHtml(kind, label, seconds) {
  const parts = durationParts(seconds);
  return `
    <div class="time-subcard duration-field" data-duration-field="${kind}">
      <div class="time-subcard-head">
        <span class="time-subcard-title">${escapeHtml(label)}</span>
        <span class="duration-preview" id="${kind}-preview">${formatDuration(seconds)}</span>
      </div>
      <div class="duration-picker" data-duration-picker="${kind}">
        <div class="duration-wheels">
          ${durationWheelHtml(label, 'hours')}
          <span class="duration-wheel-sep" aria-hidden="true">:</span>
          ${durationWheelHtml(label, 'minutes')}
          <span class="duration-wheel-sep" aria-hidden="true">:</span>
          ${durationWheelHtml(label, 'seconds')}
        </div>
        <div class="duration-grid-popover" data-duration-popover hidden>
          <div class="duration-grid-head">
            <span data-duration-grid-title>Години · 0–99</span>
            <button type="button" class="duration-grid-close" data-duration-grid-close aria-label="Закрити">×</button>
          </div>
          <div class="duration-grid" data-duration-grid="hours" role="listbox"
            aria-label="${escapeAttr(label)}: години"></div>
          <div class="duration-grid" data-duration-grid="minutes" role="listbox"
            aria-label="${escapeAttr(label)}: хвилини" hidden></div>
          <div class="duration-grid" data-duration-grid="seconds" role="listbox"
            aria-label="${escapeAttr(label)}: секунди" hidden></div>
        </div>
      </div>
      <input type="hidden" data-duration="${kind}" data-part="hours" value="${parts.hours}">
      <input type="hidden" data-duration="${kind}" data-part="minutes" value="${parts.minutes}">
      <input type="hidden" data-duration="${kind}" data-part="seconds" value="${parts.seconds}">
    </div>
  `;
}

function singleDictionaryFieldHtml(stateKey, options = {}) {
  const config = SINGLE_FIELDS[stateKey];
  const customValue = draft[config.customKey] || '';
  const hasCustomValue = Boolean(singleLine(customValue));
  const isOpen = hasCustomValue || openCustomDisclosures.has(stateKey);
  const className = options.extraClass ? `field ${options.extraClass}` : 'field';
  return `
    <div class="${className}">
      ${
        stateKey === 'inventories'
          ? `<div class="field-head">
               <label for="${config.inputId}">${escapeHtml(config.label)}</label>
               <a class="link-small" href="#/settings/templates/inventory">Керувати номерами</a>
             </div>`
          : `<label for="${config.inputId}">${escapeHtml(config.label)}</label>`
      }
      <div id="${config.comboId}"></div>
      ${customDisclosureHtml({
        key: stateKey,
        isOpen,
        hasValue: hasCustomValue,
        inputHtml: `
          <label class="sub-label" for="${config.customId}">Власний варіант</label>
          <input class="input" id="${config.customId}" type="text" maxlength="300"
            data-custom-single="${stateKey}" value="${escapeAttr(customValue)}"
            placeholder="${escapeAttr(config.customPlaceholder)}">
        `,
        buttonAttr: `data-save-custom="${stateKey}"`,
        buttonLabel: config.saveLabel,
        hintHtml: stateKey === 'inventories' ? escapeHtml(inventorySaveHintText()) : '',
        hintId: stateKey === 'inventories' ? 'inventory-save-hint' : ''
      })}
    </div>
  `;
}

export function disposeEntryForm() {
  durationPickerCleanups.forEach((cleanup) => cleanup());
  durationPickerCleanups = [];
  if (beforeUnloadHandler) {
    window.removeEventListener('beforeunload', beforeUnloadHandler);
    beforeUnloadHandler = null;
  }
  draft = null;
  activeDirty = false;
  currentCombos = {};
  openCustomDisclosures = new Set();
}

function scrollToServiceType(behavior = 'instant') {
  const field =
    document.getElementById('serviceType-input')?.closest('.field') ||
    document.getElementById('serviceType-combo');
  if (!field) return;

  const topbar = document.querySelector('.topbar');
  const topbarPosition = topbar ? getComputedStyle(topbar).position : '';
  const stickyOffset =
    topbar && (topbarPosition === 'sticky' || topbarPosition === 'fixed')
      ? topbar.getBoundingClientRect().height
      : 0;
  const topGap = 12;
  const targetTop = Math.max(
    0,
    Math.round(field.getBoundingClientRect().top + window.scrollY - stickyOffset - topGap)
  );
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  window.scrollTo({
    top: targetTop,
    behavior: reducedMotion ? 'instant' : behavior
  });
}

function focusServiceTypeInput() {
  if (document.querySelector('dialog[open]')) return;
  currentCombos.serviceTypes?.focus({ preventScroll: true, open: false });
}

export function renderEntryForm(container, options = {}) {
  disposeEntryForm();
  const editing = Boolean(options.entry && !options.copy);
  const copying = Boolean(options.entry && options.copy);
  draft = options.entry ? draftFromEntry(options.entry, copying) : createEmptyDraft();
  currentTemplateOptions = { fault: [], work: [], material: [], note: [] };
  activeDirty = false;

  if (options.savedMessage) {
    lastSavedMessage = options.savedMessage;
    savedMessageToken += 1;
    const token = savedMessageToken;
    setTimeout(() => {
      if (token !== savedMessageToken) return;
      lastSavedMessage = '';
      const banner = document.getElementById('saved-banner');
      if (!banner) return;
      const anchor = document.getElementById('serviceType-input');
      const beforeTop = anchor ? anchor.getBoundingClientRect().top : null;
      banner.remove();
      if (anchor && beforeTop !== null) {
        const delta = anchor.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 0.5) {
          window.scrollBy({ top: delta, behavior: 'instant' });
        }
      }
    }, 10000);
  }

  const title = editing ? 'Редагування запису' : copying ? 'Копія запису' : 'Новий запис';
  const eyebrow = editing ? 'Редагування' : copying ? 'Швидке дублювання' : 'Щоденний журнал';
  const submitLabel = editing ? 'Зберегти зміни' : 'Зберегти запис';
  const equipmentName = draft.equipmentName;

  container.innerHTML = `
    <form class="entry-form" id="entry-form" novalidate>
      <div class="page-head">
        <div>
          <div class="eyebrow">${escapeHtml(eyebrow)}</div>
          <h1>${escapeHtml(title)}</h1>
          <p class="page-subtitle">${
            editing
              ? 'Змініть потрібні поля. Номер і дати перераховуються автоматично.'
              : copying
                ? 'Дати встановлено на сьогодні. Перевірте поля та збережіть як новий запис.'
                : 'Заповніть поля зверху вниз. Дати, локація, вид робіт і відповідальний уже підставлені.'
          }</p>
        </div>
        <div class="entry-number" aria-live="polite">
          <span class="entry-number-label">${editing ? 'Номер запису' : 'Порядковий номер'}</span>
          <span class="entry-number-value" id="entry-number-value">—</span>
          <span class="entry-number-date" id="entry-number-date">вкажіть дату ремонту</span>
        </div>
      </div>

      ${lastSavedMessage ? `
        <div class="alert alert-success saved-banner" id="saved-banner" role="status">
          ${icon('save')}
          <div>${escapeHtml(lastSavedMessage)}</div>
          <button type="button" class="icon-button" id="saved-banner-close" aria-label="Закрити">×</button>
        </div>
      ` : ''}

      <div id="form-alert"></div>

      <section class="card form-section">
        <div class="section-head">
          <span class="section-num">1</span>
          <div><h2>Облік</h2><p>Дати та локація</p></div>
        </div>
        <div class="field-grid">
          <div class="field">
            <label for="brokenDate">Дата поломки</label>
            <input class="input" type="date" id="brokenDate" data-field="brokenDate" value="${escapeAttr(draft.brokenDate)}" required>
            <span class="field-hint" id="brokenDate-display">${escapeHtml(displayDate(draft.brokenDate) || 'Оберіть дату')}</span>
          </div>
          <div class="field">
            <label for="repairDate">Дата ремонту</label>
            <input class="input" type="date" id="repairDate" data-field="repairDate" value="${escapeAttr(draft.repairDate)}" required>
            <span class="field-hint" id="repairDate-display">${escapeHtml(displayDate(draft.repairDate) || 'Оберіть дату')}</span>
          </div>
          ${singleDictionaryFieldHtml('locations', { extraClass: 'span-2' })}
        </div>
      </section>

      <section class="card form-section">
        <div class="section-head">
          <span class="section-num">2</span>
          <div><h2>Обладнання</h2><p>Вид обслуговування, назва та інвентарний номер</p></div>
        </div>
        <div class="field-grid">
          ${singleDictionaryFieldHtml('serviceTypes', { extraClass: 'span-2' })}
          <div class="field">
            <label for="equipment-input">Найменування обладнання</label>
            <div id="equipment-combo"></div>
            ${customDisclosureHtml({
              key: 'equipment',
              isOpen: Boolean(singleLine(draft.equipmentCustom)),
              hasValue: Boolean(singleLine(draft.equipmentCustom)),
              inputHtml: `
                <label class="sub-label" for="equipment-custom">Власна назва обладнання</label>
                <input class="input" id="equipment-custom" type="text" maxlength="300"
                  data-custom-single="equipment" value="${escapeAttr(draft.equipmentCustom)}"
                  placeholder="Власна назва обладнання">
              `,
              buttonAttr: 'data-save-custom="equipment"',
              buttonLabel: 'Зберегти обладнання в довідник',
              hintHtml: 'Власна назва замінить вибрану. Шаблони залишаться від вибраного обладнання.'
            })}
          </div>
          ${singleDictionaryFieldHtml('inventories')}
        </div>
      </section>

      <section class="card form-section">
        <div class="section-head">
          <span class="section-num">3</span>
          <div><h2>Несправність і виконані роботи</h2><p>Позначте потрібні варіанти або додайте свій текст</p></div>
        </div>
        <div id="template-groups" class="template-groups"></div>
      </section>

      <section class="card form-section">
        <div class="section-head">
          <span class="section-num">4</span>
          <div><h2>Час і відповідальний</h2><p>Тривалість простою, час ремонту та прізвище</p></div>
        </div>
        <div class="time-responsible-grid">
          ${durationFieldHtml('downtime', 'Простій', draft.downtimeSec)}
          ${durationFieldHtml('workTime', 'Час виконання ремонту', draft.workTimeSec)}
          <p class="field-hint duration-shared-hint">
            Клік по колесу — сітка чисел. Формат ГГ:ХХ:СС, години можуть бути більшими за 24.
          </p>
          <div class="time-subcard responsible-card">
            <div class="time-subcard-head">
              <label class="time-subcard-title" for="responsible">Відповідальний за виконані роботи</label>
            </div>
            <div class="responsible-body">
              <input class="input" type="text" id="responsible" data-field="responsible" maxlength="120"
                value="${escapeAttr(draft.responsible)}" placeholder="Прізвище">
              <span class="field-hint">Підставляється з налаштувань. У цьому записі прізвище можна змінити — історичні записи не змінюються.</span>
            </div>
          </div>
        </div>
      </section>

      <div class="form-footer">
        <div class="form-footer-note">${icon('info')} Дані зберігаються лише на цьому комп’ютері.</div>
        <div class="form-footer-actions">
          <button type="button" class="btn btn-secondary" id="${editing ? 'cancel-edit' : 'reset-form'}">
            ${editing ? 'Скасувати' : 'Очистити'}
          </button>
          <button type="submit" class="btn btn-primary btn-large">
            ${icon('save')} ${escapeHtml(submitLabel)}
          </button>
        </div>
      </div>
    </form>
  `;

  mountAllCombos();
  initDurationPickers(container);
  renderTemplateGroups();
  setNumberBadge();
  updateDateHint('brokenDate');
  updateDateHint('repairDate');
  refreshAllCustomButtons();
  bindFormEvents(container, { editing, copying });
  bindBeforeUnload();

  const shouldFocusServiceType = options.focusServiceType ?? (!editing && !copying);
  if (shouldFocusServiceType) {
    const scrollBehavior = options.scrollBehavior || 'instant';
    if (scrollBehavior === 'smooth') {
      requestAnimationFrame(() => {
        if (!document.getElementById('serviceType-input')) return;
        focusServiceTypeInput();
        scrollToServiceType('smooth');
      });
    } else {
      scrollToServiceType('instant');
      requestAnimationFrame(() => {
        if (!document.getElementById('serviceType-input')) return;
        focusServiceTypeInput();
        scrollToServiceType('instant');
      });
    }
  }
}

function bindBeforeUnload() {
  beforeUnloadHandler = (event) => {
    if (!activeDirty) return;
    event.preventDefault();
    event.returnValue = '';
  };
  window.addEventListener('beforeunload', beforeUnloadHandler);
}

function bindFormEvents(container, { editing, copying }) {
  const form = document.getElementById('entry-form');
  if (!form) return;

  form.addEventListener('input', (event) => {
    const target = event.target;
    if (!target) return;

    if (target.matches('[data-field]')) {
      const field = target.dataset.field;
      if (field === 'brokenDate' || field === 'repairDate') {
        draft[field] = target.value;
        updateDateHint(field);
        if (field === 'repairDate') setNumberBadge();
        target.removeAttribute('aria-invalid');
      } else if (field === 'responsible') {
        draft.responsible = target.value;
      }
      markDirty();
      clearFormAlert();
      return;
    }

    if (target.matches('[data-custom-single]')) {
      const key = target.dataset.customSingle;
      if (key === 'equipment') draft.equipmentCustom = target.value;
      else {
        const config = SINGLE_FIELDS[key];
        if (config) draft[config.customKey] = target.value;
      }
      refreshCustomSaveButton(key);
      syncCustomDisclosureState(key, Boolean(singleLine(target.value)));
      markDirty();
      clearFormAlert();
      return;
    }

    if (target.matches('[data-custom-template]')) {
      const kind = target.dataset.customTemplate;
      const config = TEMPLATE_KINDS[kind];
      if (config) draft[config.customKey] = target.value;
      refreshTemplateSaveButton(kind);
      syncCustomDisclosureState(`template-${kind}`, Boolean(cleanMultiline(target.value)));
      markDirty();
      clearFormAlert();
      return;
    }

    if (target.matches('[data-duration]')) {
      const kind = target.dataset.duration;
      updateDurationPreview(kind);
      markDirty();
      clearFormAlert();
    }
  });

  form.addEventListener('change', (event) => {
    const target = event.target;
    if (!target) return;
    if (target.matches('[data-field="brokenDate"], [data-field="repairDate"]')) {
      const field = target.dataset.field;
      draft[field] = target.value;
      updateDateHint(field);
      if (field === 'repairDate') setNumberBadge();
      markDirty();
    }
    if (target.matches('[data-template-kind]')) {
      const kind = target.dataset.templateKind;
      const id = target.dataset.templateId;
      const config = TEMPLATE_KINDS[kind];
      const option = currentTemplateOptions[kind]?.find((item) => item.id === id);
      const label = target.closest('.check-option');
      if (!config || !option) return;
      const list = draft[config.formKey] || [];
      const exists = list.some((item) => item.id === id);
      if (target.checked && !exists) {
        list.push({ id, text: option.text });
      } else if (!target.checked && exists) {
        draft[config.formKey] = list.filter((item) => item.id !== id);
      }
      label?.classList.toggle('is-checked', target.checked);
      markDirty();
    }
  });

  form.addEventListener(
    'toggle',
    (event) => {
      const details = event.target;
      if (!details?.matches?.('[data-custom-disclosure]')) return;
      const key = details.dataset.customDisclosure;
      if (!key) return;
      if (details.open) openCustomDisclosures.add(key);
      else openCustomDisclosures.delete(key);
    },
    true
  );

  form.addEventListener('click', async (event) => {
    const disclosureToggle = event.target.closest('.custom-disclosure-toggle');
    if (disclosureToggle) {
      const details = disclosureToggle.closest('[data-custom-disclosure]');
      if (details) {
        requestAnimationFrame(() => {
          if (details.open) {
            details.querySelector('input, textarea')?.focus();
          }
        });
      }
      return;
    }

    const closeSaved = event.target.closest('#saved-banner-close');
    if (closeSaved) {
      lastSavedMessage = '';
      document.getElementById('saved-banner')?.remove();
      return;
    }

    const templateButton = event.target.closest('[data-save-template]');
    if (templateButton) {
      event.preventDefault();
      await saveTemplateToDictionary(templateButton.dataset.saveTemplate, templateButton);
      return;
    }

    const customButton = event.target.closest('[data-save-custom]');
    if (customButton) {
      event.preventDefault();
      await saveSingleToDictionary(customButton.dataset.saveCustom, customButton);
      return;
    }

    const resetButton = event.target.closest('#reset-form');
    if (resetButton) {
      if (activeDirty) {
        const confirmed = await confirmDialog({
          title: 'Очистити форму?',
          message: 'Усі введені, але ще не збережені дані буде втрачено.',
          confirmLabel: 'Очистити',
          danger: true
        });
        if (!confirmed) return;
      }
      renderEntryForm(container, { focusServiceType: true, scrollBehavior: 'smooth' });
      return;
    }

    const cancelButton = event.target.closest('#cancel-edit');
    if (cancelButton) {
      if (activeDirty) {
        const confirmed = await confirmDialog({
          title: 'Скасувати редагування?',
          message: 'Незбережені зміни буде втрачено.',
          confirmLabel: 'Скасувати зміни',
          danger: true
        });
        if (!confirmed) return;
      }
      disposeEntryForm();
      location.hash = '#/journal';
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await saveEntry(container, { editing, copying });
  });

  form.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      form.requestSubmit();
    }
  });
}

async function saveTemplateToDictionary(kind, button) {
  const config = TEMPLATE_KINDS[kind];
  const textarea = document.querySelector(`[data-custom-template="${kind}"]`);
  const text = singleLine(textarea?.value || '');
  if (!draft.equipmentId) {
    toast('Спочатку виберіть обладнання з довідника.', 'warning');
    return;
  }
  if (!text) {
    toast('Введіть текст власного варіанта.', 'warning');
    return;
  }
  setBusy(button, true, 'Збереження…');
  try {
    const existing = state.templates[kind].find(
      (item) =>
        item.equipmentId === draft.equipmentId &&
        item.text.toLocaleLowerCase('uk') === text.toLocaleLowerCase('uk')
    );
    let item = existing;
    if (!item) {
      const now = new Date().toISOString();
      item = {
        id: uid(),
        equipmentId: draft.equipmentId,
        text,
        archived: false,
        createdAt: now,
        updatedAt: now
      };
      await putRecord(config.store, item);
      state.templates[kind].push(item);
      toast('Варіант додано до довідника шаблонів.', 'success');
    } else if (item.archived) {
      item = { ...item, archived: false, updatedAt: new Date().toISOString() };
      await putRecord(config.store, item);
      const index = state.templates[kind].findIndex((row) => row.id === item.id);
      if (index >= 0) state.templates[kind][index] = item;
      toast('Варіант відновлено з архіву та вибрано.', 'success');
    }
    if (!draft[config.formKey].some((row) => row.id === item.id)) {
      draft[config.formKey].push({ id: item.id, text: item.text });
    }
    draft[config.customKey] = '';
    openCustomDisclosures.delete(`template-${kind}`);
    renderTemplateGroups();
    markDirty();
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
  } catch (error) {
    toast(error.message || 'Не вдалося зберегти варіант у довідник.', 'error');
  } finally {
    setBusy(button, false);
  }
}

async function saveSingleToDictionary(key, button) {
  const isEquipment = key === 'equipment';
  const stateKey = key;
  const config = isEquipment ? null : SINGLE_FIELDS[key];
  const inputId = isEquipment ? 'equipment-custom' : config.customId;
  const input = document.getElementById(inputId);
  const text = singleLine(input?.value || '');
  if (!text) {
    toast('Введіть власне значення.', 'warning');
    return;
  }
  if (stateKey === 'inventories' && !draft.equipmentId) {
    toast('Спочатку виберіть обладнання з довідника.', 'warning');
    return;
  }
  setBusy(button, true, 'Збереження…');
  try {
    const field = stateKey === 'inventories' ? 'value' : 'name';
    const existing = state[stateKey].find((item) => {
      if (stateKey === 'inventories' && item.equipmentId !== draft.equipmentId) return false;
      return singleLine(item[field] || item.name).toLocaleLowerCase('uk') === text.toLocaleLowerCase('uk');
    });
    let item = existing;
    const now = new Date().toISOString();
    if (!item) {
      item = {
        id: uid(),
        ...(stateKey === 'inventories' ? { equipmentId: draft.equipmentId } : {}),
        [field]: text,
        name: text,
        archived: false,
        isDefault: false,
        createdAt: now,
        updatedAt: now
      };
      await putRecord(isEquipment ? STORES.equipment : storeForStateKey(stateKey), item);
      state[stateKey].push(item);
      toast(
        stateKey === 'inventories'
          ? 'Інвентарний номер додано для вибраного обладнання.'
          : 'Значення додано до довідника.',
        'success'
      );
    } else if (item.archived) {
      item = { ...item, archived: false, updatedAt: now };
      await putRecord(isEquipment ? STORES.equipment : storeForStateKey(stateKey), item);
      const index = state[stateKey].findIndex((row) => row.id === item.id);
      if (index >= 0) state[stateKey][index] = item;
      toast('Значення відновлено з архіву.', 'success');
    }

    if (isEquipment) {
      const changed = draft.equipmentId !== item.id;
      draft.equipmentId = item.id;
      draft.equipmentName = item.name;
      draft.equipmentCustom = '';
      if (input) input.value = '';
      if (changed) {
        draft.inventory = '';
        draft.faults = [];
        draft.works = [];
        draft.materials = [];
        draft.notes = [];
      }
      mountEquipmentCombo();
      if (changed) {
        mountDictionaryCombo('inventories');
        refreshInventorySaveHint();
      }
      renderTemplateGroups();
      syncCustomDisclosureState('equipment', false, { close: true });
    } else {
      draft[config.draftKey] = item[field] || item.name;
      draft[config.customKey] = '';
      if (input) input.value = '';
      mountDictionaryCombo(stateKey);
      syncCustomDisclosureState(stateKey, false, { close: true });
    }
    refreshCustomSaveButton(key);
    markDirty();
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
  } catch (error) {
    toast(error.message || 'Не вдалося зберегти значення в довідник.', 'error');
  } finally {
    setBusy(button, false);
  }
}

function storeForStateKey(stateKey) {
  return {
    equipment: STORES.equipment,
    inventories: STORES.inventories,
    locations: STORES.locations,
    serviceTypes: STORES.serviceTypes
  }[stateKey];
}

async function saveEntry(container, { editing, copying }) {
  clearFormAlert();
  const errors = [];

  if (!isValidISODate(draft.brokenDate)) errors.push('Вкажіть правильну дату поломки.');
  if (!isValidISODate(draft.repairDate)) errors.push('Вкажіть правильну дату ремонту.');

  const equipmentCustom = singleLine(document.getElementById('equipment-custom')?.value || '');
  const selectedEquipment = findEquipment(draft.equipmentId);
  const equipmentName = equipmentCustom || singleLine(draft.equipmentName) || selectedEquipment?.name || '';
  if (!equipmentName) errors.push('Вкажіть найменування обладнання.');

  const durations = {};
  for (const kind of ['downtime', 'workTime']) {
    const parts = readDurationParts(kind);
    const error = validateDurationParts(parts.hours, parts.minutes, parts.seconds);
    if (error) errors.push(`${kind === 'downtime' ? 'Простій' : 'Час виконання ремонту'}: ${error}`);
    else durations[kind] = secondsFromParts(parts.hours, parts.minutes, parts.seconds);
  }

  if (errors.length) {
    showFormAlert(errors.join(' '));
    if (!isValidISODate(draft.repairDate)) document.getElementById('repairDate')?.focus();
    else if (!isValidISODate(draft.brokenDate)) document.getElementById('brokenDate')?.focus();
    else if (!equipmentName) document.getElementById('equipment-input')?.focus();
    return;
  }

  const inventoryCustom = singleLine(document.getElementById('inventory-custom')?.value || '');
  const locationCustom = singleLine(document.getElementById('location-custom')?.value || '');
  const serviceCustom = singleLine(document.getElementById('serviceType-custom')?.value || '');
  const responsible = singleLine(document.getElementById('responsible')?.value || '');

  const now = new Date().toISOString();
  const entry = {
    id: draft.id || uid(),
    createdAt: draft.createdAt || now,
    updatedAt: now,
    brokenDate: draft.brokenDate,
    repairDate: draft.repairDate,
    equipmentId: draft.equipmentId || null,
    equipmentName,
    inventory: inventoryCustom || singleLine(draft.inventory),
    location: locationCustom || singleLine(draft.location),
    serviceType: serviceCustom || singleLine(draft.serviceType),
    faults: draft.faults.map((item) => ({ id: item.id, text: singleLine(item.text) })).filter((item) => item.text),
    faultCustom: cleanMultiline(document.getElementById('custom-fault')?.value || draft.faultCustom || ''),
    works: draft.works.map((item) => ({ id: item.id, text: singleLine(item.text) })).filter((item) => item.text),
    workCustom: cleanMultiline(document.getElementById('custom-work')?.value || draft.workCustom || ''),
    materials: draft.materials.map((item) => ({ id: item.id, text: singleLine(item.text) })).filter((item) => item.text),
    materialCustom: cleanMultiline(document.getElementById('custom-material')?.value || draft.materialCustom || ''),
    notes: draft.notes.map((item) => ({ id: item.id, text: singleLine(item.text) })).filter((item) => item.text),
    noteCustom: cleanMultiline(document.getElementById('custom-note')?.value || draft.noteCustom || ''),
    responsible,
    downtimeSec: durations.downtime,
    workTimeSec: durations.workTime
  };

  const submitButton = document.querySelector('#entry-form button[type="submit"]');
  setBusy(submitButton, true, 'Збереження…');
  try {
    await putRecord(STORES.entries, entry);
    await loadState();
    activeDirty = false;
    window.dispatchEvent(new CustomEvent('workjournal:data-changed'));
    const sequence = buildSequenceMap(state.entries).get(entry.id) || 1;

    if (editing || copying) {
      toast(
        copying
          ? `Копію збережено як запис №${sequence} за ${displayDate(entry.repairDate)}.`
          : `Зміни до запису №${sequence} збережено.`,
        'success'
      );
      disposeEntryForm();
      location.hash = '#/journal';
      return;
    }

    const message = `Запис №${sequence} за ${displayDate(entry.repairDate)} збережено. Можна вносити наступний.`;
    toast(message, 'success');
    renderEntryForm(container, {
      savedMessage: message,
      focusServiceType: true,
      scrollBehavior: 'smooth'
    });
  } catch (error) {
    showFormAlert(error.message || 'Не вдалося зберегти запис. Спробуйте ще раз.');
    toast('Запис не збережено. Дані у формі залишилися.', 'error');
  } finally {
    setBusy(submitButton, false);
  }
}
