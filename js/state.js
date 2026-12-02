// Єдиний стан застосунку в пам'яті. Дані завжди перечитуються з IndexedDB
// після змін, щоб інтерфейс не показував застарілі значення.

import { COLUMNS, DEFAULT_COLUMN_LABELS, TEMPLATE_KINDS, TEMPLATE_KIND_ORDER } from './constants.js';
import { readEverything } from './db.js';
import { compareText, singleLine } from './util.js';

export const state = {
  entries: [],
  equipment: [],
  inventories: [],
  locations: [],
  serviceTypes: [],
  templates: {
    fault: [],
    work: [],
    material: [],
    note: []
  },
  settings: {},
  meta: {},
  columns: [...DEFAULT_COLUMN_LABELS],
  loaded: false
};

export function normalizeColumnLabels(value) {
  const source = Array.isArray(value) ? value : [];
  return COLUMNS.map((column, index) => singleLine(source[index]) || column.defaultLabel);
}

function normalizeDictionaryItem(item) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string') return null;
  const name = singleLine(item.name ?? item.value ?? '');
  if (!name) return null;
  return {
    ...item,
    name,
    value: singleLine(item.value ?? item.name ?? ''),
    archived: Boolean(item.archived),
    isDefault: Boolean(item.isDefault)
  };
}

function normalizeInventoryItem(item) {
  const normalized = normalizeDictionaryItem(item);
  if (!normalized) return null;
  const equipmentId = typeof item.equipmentId === 'string' && item.equipmentId ? item.equipmentId : null;
  return { ...normalized, equipmentId };
}

function normalizeTemplate(item) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string') return null;
  const text = singleLine(item.text);
  if (!text || typeof item.equipmentId !== 'string') return null;
  return { ...item, text, archived: Boolean(item.archived) };
}

export async function loadState() {
  const data = await readEverything();

  state.entries = (data.entries || []).filter(
    (entry) => entry && typeof entry === 'object' && typeof entry.id === 'string'
  );
  state.equipment = (data.equipment || []).map(normalizeDictionaryItem).filter(Boolean);
  state.inventories = (data.inventories || []).map(normalizeInventoryItem).filter(Boolean);
  state.locations = (data.locations || []).map(normalizeDictionaryItem).filter(Boolean);
  state.serviceTypes = (data.serviceTypes || []).map(normalizeDictionaryItem).filter(Boolean);

  for (const kind of TEMPLATE_KIND_ORDER) {
    state.templates[kind] = (data[TEMPLATE_KINDS[kind].store] || [])
      .map(normalizeTemplate)
      .filter(Boolean);
  }

  state.settings = {};
  for (const row of data.settings || []) {
    if (row && typeof row.key === 'string') state.settings[row.key] = row.value;
  }
  state.meta = {};
  for (const row of data.meta || []) {
    if (row && typeof row.key === 'string') state.meta[row.key] = row.value;
  }
  state.columns = normalizeColumnLabels(state.settings.columns);
  state.loaded = true;
  return state;
}

export function columnLabel(key) {
  const index = COLUMNS.findIndex((column) => column.key === key);
  return index >= 0 ? state.columns[index] : key;
}

export function activeItems(stateKey) {
  return [...state[stateKey]]
    .filter((item) => !item.archived)
    .sort((a, b) => compareText(a.name, b.name));
}

export function archivedItems(stateKey) {
  return [...state[stateKey]]
    .filter((item) => item.archived)
    .sort((a, b) => compareText(a.name, b.name));
}

export function findItem(stateKey, id) {
  return state[stateKey].find((item) => item.id === id) || null;
}

export function findItemByName(stateKey, name) {
  const needle = singleLine(name).toLocaleLowerCase('uk');
  if (!needle) return null;
  return state[stateKey].find((item) => item.name.toLocaleLowerCase('uk') === needle) || null;
}

export function defaultItem(stateKey) {
  return state[stateKey].find((item) => item.isDefault && !item.archived) || null;
}

export function findEquipment(id) {
  return state.equipment.find((item) => item.id === id) || null;
}

export function findEquipmentByName(name) {
  return findItemByName('equipment', name);
}

export function inventoriesFor(equipmentId, includeArchived = false) {
  if (!equipmentId) return [];
  return state.inventories
    .filter((item) => item.equipmentId === equipmentId && (includeArchived || !item.archived))
    .sort((a, b) => compareText(a.value || a.name, b.value || b.name));
}

export function unboundInventories() {
  return state.inventories
    .filter((item) => !item.equipmentId)
    .sort((a, b) => compareText(a.value || a.name, b.value || b.name));
}

export function templatesFor(kind, equipmentId, includeArchived = false) {
  const items = state.templates[kind] || [];
  return items
    .filter((item) => item.equipmentId === equipmentId && (includeArchived || !item.archived))
    .sort((a, b) => compareText(a.text, b.text));
}

export function responsibleName() {
  return singleLine(state.settings.responsibleName ?? '');
}

export function lastBackupAt() {
  return state.meta.lastBackupAt || '';
}

export function entriesForDate(repairDate) {
  return state.entries.filter((entry) => entry.repairDate === repairDate);
}
