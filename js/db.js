// Робота з IndexedDB: відкриття бази, транзакції, налаштування, резервні копії.

import {
  ALL_STORES,
  DB_NAME,
  DB_VERSION,
  APP_VERSION,
  DEFAULT_COLUMN_LABELS,
  DEFAULT_SERVICE_TYPES,
  META_KEYS,
  SETTINGS_KEYS,
  STORES
} from './constants.js';
import { uid } from './util.js';

let db = null;
let opening = null;

export class DatabaseError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'DatabaseError';
    this.cause = cause;
  }
}

function describeError(error, fallback) {
  if (!error) return fallback;
  if (error.name === 'QuotaExceededError') {
    return 'Недостатньо місця в локальному сховищі браузера. Звільніть місце на диску та спробуйте ще раз.';
  }
  if (error.name === 'VersionError') {
    return 'Локальна база створена новішою версією програми. Оновіть сторінку або відкрийте актуальну версію.';
  }
  if (error.name === 'InvalidStateError') {
    return 'Локальна база зараз недоступна. Перезапустіть браузер і спробуйте ще раз.';
  }
  return error.message || fallback;
}

function upgradeDatabase(database, oldVersion) {
  const create = (name, options, indexes = []) => {
    if (!database.objectStoreNames.contains(name)) {
      const store = database.createObjectStore(name, options);
      for (const index of indexes) {
        store.createIndex(index.name, index.keyPath, index.options || {});
      }
    }
  };

  create(STORES.entries, { keyPath: 'id' }, [
    { name: 'repairDate', keyPath: 'repairDate' },
    { name: 'createdAt', keyPath: 'createdAt' }
  ]);
  create(STORES.equipment, { keyPath: 'id' }, [{ name: 'name', keyPath: 'name' }]);
  create(STORES.inventories, { keyPath: 'id' }, [{ name: 'value', keyPath: 'value' }]);
  create(STORES.locations, { keyPath: 'id' }, [{ name: 'name', keyPath: 'name' }]);
  create(STORES.serviceTypes, { keyPath: 'id' }, [{ name: 'name', keyPath: 'name' }]);
  create(STORES.faultTemplates, { keyPath: 'id' }, [
    { name: 'equipmentId', keyPath: 'equipmentId' }
  ]);
  create(STORES.workTemplates, { keyPath: 'id' }, [
    { name: 'equipmentId', keyPath: 'equipmentId' }
  ]);
  create(STORES.materialTemplates, { keyPath: 'id' }, [
    { name: 'equipmentId', keyPath: 'equipmentId' }
  ]);
  create(STORES.noteTemplates, { keyPath: 'id' }, [
    { name: 'equipmentId', keyPath: 'equipmentId' }
  ]);
  create(STORES.settings, { keyPath: 'key' });
  create(STORES.meta, { keyPath: 'key' });

  // Версія 1 — початкова схема. Для майбутніх версій сюди додаються
  // послідовні кроки міграції з перевіркою oldVersion.
  if (oldVersion < 1) {
    // Усі сховища вже створені вище.
  }
}

export function isIndexedDBSupported() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function openDatabase() {
  if (db) return Promise.resolve(db);
  if (opening) return opening;
  if (!isIndexedDBSupported()) {
    return Promise.reject(
      new DatabaseError(
        'Цей браузер не підтримує IndexedDB. Скористайтеся актуальною версією Chrome або Edge.'
      )
    );
  }

  opening = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      opening = null;
      reject(new DatabaseError(describeError(error, 'Не вдалося відкрити локальну базу.'), error));
      return;
    }

    request.onupgradeneeded = (event) => {
      try {
        upgradeDatabase(request.result, event.oldVersion);
      } catch (error) {
        request.transaction?.abort();
        reject(new DatabaseError('Не вдалося підготувати структуру бази даних.', error));
      }
    };

    request.onsuccess = () => {
      db = request.result;
      db.onversionchange = () => {
        db.close();
        db = null;
        opening = null;
        window.dispatchEvent(new CustomEvent('workjournal:dbversionchange'));
      };
      resolve(db);
    };

    request.onerror = () => {
      opening = null;
      reject(new DatabaseError(describeError(request.error, 'Не вдалося відкрити локальну базу.'), request.error));
    };

    request.onblocked = () => {
      // Не відхиляємо одразу: користувач може закрити іншу вкладку.
      console.warn('Work Journal: відкриття бази заблоковано іншою вкладкою.');
    };
  });

  return opening;
}

function requireDb() {
  if (!db) {
    throw new DatabaseError('Локальна база ще не відкрита. Оновіть сторінку.');
  }
  return db;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new DatabaseError(describeError(request.error, 'Помилка читання локальних даних.'), request.error));
  });
}

export async function readAll(storeName) {
  const database = requireDb();
  try {
    const tx = database.transaction(storeName, 'readonly');
    const done = transactionDone(tx);
    const request = tx.objectStore(storeName).getAll();
    const result = await requestResult(request);
    await done;
    return result;
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося прочитати локальні дані.'), error);
  }
}

export async function getRecord(storeName, key) {
  const database = requireDb();
  try {
    const tx = database.transaction(storeName, 'readonly');
    const done = transactionDone(tx);
    const request = tx.objectStore(storeName).get(key);
    const result = await requestResult(request);
    await done;
    return result;
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося прочитати запис.'), error);
  }
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(new DatabaseError(describeError(tx.error, 'Помилка транзакції локальної бази.'), tx.error));
    tx.onabort = () =>
      reject(new DatabaseError(describeError(tx.error, 'Транзакцію локальної бази скасовано.'), tx.error));
  });
}

export async function putRecord(storeName, value) {
  const database = requireDb();
  try {
    const tx = database.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    await transactionDone(tx);
    return value;
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося зберегти дані.'), error);
  }
}

export async function putMany(storeName, values) {
  const database = requireDb();
  try {
    const tx = database.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const value of values) store.put(value);
    await transactionDone(tx);
    return values;
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося зберегти дані.'), error);
  }
}

export async function deleteRecord(storeName, key) {
  const database = requireDb();
  try {
    const tx = database.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    await transactionDone(tx);
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося видалити запис.'), error);
  }
}

const EQUIPMENT_TEMPLATE_STORES = [
  STORES.faultTemplates,
  STORES.workTemplates,
  STORES.materialTemplates,
  STORES.noteTemplates
];

// Атомарне видалення обладнання: прив’язані інвентарні номери відв’язуються
// (equipmentId: null), а прив’язані шаблони видаляються в тій самій транзакції.
export async function deleteEquipmentAndUnlinkInventories(equipmentId) {
  if (!equipmentId) return { unlinkedInventories: 0, deletedTemplates: 0 };
  const database = requireDb();
  try {
    const targetStores = [STORES.equipment, STORES.inventories, ...EQUIPMENT_TEMPLATE_STORES];
    const tx = database.transaction(targetStores, 'readwrite');
    const done = transactionDone(tx);
    const now = new Date().toISOString();
    let unlinkedInventories = 0;
    let deletedTemplates = 0;

    tx.objectStore(STORES.equipment).delete(equipmentId);

    const inventoryStore = tx.objectStore(STORES.inventories);
    const inventoryRequest = inventoryStore.getAll();
    inventoryRequest.onsuccess = () => {
      for (const row of inventoryRequest.result || []) {
        if (row && row.equipmentId === equipmentId) {
          inventoryStore.put({
            ...row,
            equipmentId: null,
            isDefault: false,
            updatedAt: now
          });
          unlinkedInventories += 1;
        }
      }
    };

    for (const storeName of EQUIPMENT_TEMPLATE_STORES) {
      const templateStore = tx.objectStore(storeName);
      if (typeof IDBKeyRange !== 'undefined' && templateStore.indexNames?.contains('equipmentId')) {
        const keysRequest = templateStore.index('equipmentId').getAllKeys(IDBKeyRange.only(equipmentId));
        keysRequest.onsuccess = () => {
          for (const key of keysRequest.result || []) {
            templateStore.delete(key);
            deletedTemplates += 1;
          }
        };
      } else {
        const allRequest = templateStore.getAll();
        allRequest.onsuccess = () => {
          for (const row of allRequest.result || []) {
            if (row && row.equipmentId === equipmentId) {
              templateStore.delete(row.id);
              deletedTemplates += 1;
            }
          }
        };
      }
    }

    await done;
    return { unlinkedInventories, deletedTemplates };
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося видалити обладнання.'), error);
  }
}

export async function getSettings() {
  const rows = await readAll(STORES.settings);
  const result = {};
  for (const row of rows) result[row.key] = row.value;
  return result;
}

export async function saveSetting(key, value) {
  return putRecord(STORES.settings, { key, value });
}

export async function saveSettings(values) {
  const rows = Object.entries(values).map(([key, value]) => ({ key, value }));
  return putMany(STORES.settings, rows);
}

export async function getMeta() {
  const rows = await readAll(STORES.meta);
  const result = {};
  for (const row of rows) result[row.key] = row.value;
  return result;
}

export async function saveMeta(values) {
  const rows = Object.entries(values).map(([key, value]) => ({ key, value }));
  return putMany(STORES.meta, rows);
}

export async function setMetaValue(key, value) {
  return putRecord(STORES.meta, { key, value });
}

function migrateLegacyColumnLabels(stored) {
  if (!Array.isArray(stored)) return [...DEFAULT_COLUMN_LABELS];
  if (stored[13] !== 'Час виконання рем.') return null;
  const targetLabel = DEFAULT_COLUMN_LABELS[13];
  const needle = targetLabel.toLocaleLowerCase('uk');
  const hasDuplicateElsewhere = stored.some(
    (label, index) => index !== 13 && String(label ?? '').trim().toLocaleLowerCase('uk') === needle
  );
  if (hasDuplicateElsewhere) return null;
  const next = [...stored];
  next[13] = targetLabel;
  return next;
}

// Початкові налаштування створюються лише один раз. Повторний запуск
// програми не перезаписує довідники чи записи.
export async function ensureDefaults() {
  const database = requireDb();
  try {
    const metaRows = await readAll(STORES.meta);
    const meta = Object.fromEntries(metaRows.map((row) => [row.key, row.value]));
    const settingsRows = await readAll(STORES.settings);
    const settings = Object.fromEntries(settingsRows.map((row) => [row.key, row.value]));
    const existingTypes = await readAll(STORES.serviceTypes);

    if (!meta[META_KEYS.initialized]) {
      const now = new Date().toISOString();
      const seededTypes = DEFAULT_SERVICE_TYPES.map((type, index) => ({
        id: uid(),
        name: type.name,
        archived: false,
        isDefault: Boolean(type.isDefault),
        createdAt: now,
        updatedAt: now,
        sortOrder: index
      }));

      const tx = database.transaction([STORES.settings, STORES.meta, STORES.serviceTypes], 'readwrite');
      const done = transactionDone(tx);
      const settingsStore = tx.objectStore(STORES.settings);
      const metaStore = tx.objectStore(STORES.meta);
      const typesStore = tx.objectStore(STORES.serviceTypes);

      const nextColumns = migrateLegacyColumnLabels(settings[SETTINGS_KEYS.columns]);
      if (nextColumns) {
        settingsStore.put({ key: SETTINGS_KEYS.columns, value: nextColumns });
      }
      if (typeof settings[SETTINGS_KEYS.responsibleName] !== 'string') {
        settingsStore.put({ key: SETTINGS_KEYS.responsibleName, value: '' });
      }
      if (existingTypes.length === 0) {
        for (const type of seededTypes) typesStore.put(type);
      }
      metaStore.put({ key: META_KEYS.initialized, value: true });
      metaStore.put({ key: META_KEYS.schemaVersion, value: DB_VERSION });
      metaStore.put({ key: META_KEYS.appVersion, value: APP_VERSION });
      metaStore.put({ key: META_KEYS.createdAt, value: now });
      await done;
      return;
    }

    // Безпечне доповнення для вже існуючої бази.
    const tx = database.transaction([STORES.settings, STORES.meta], 'readwrite');
    const done = transactionDone(tx);
    const settingsStore = tx.objectStore(STORES.settings);
    const metaStore = tx.objectStore(STORES.meta);
    const nextColumns = migrateLegacyColumnLabels(settings[SETTINGS_KEYS.columns]);
    if (nextColumns) {
      settingsStore.put({ key: SETTINGS_KEYS.columns, value: nextColumns });
    }
    if (typeof settings[SETTINGS_KEYS.responsibleName] !== 'string') {
      settingsStore.put({ key: SETTINGS_KEYS.responsibleName, value: '' });
    }
    metaStore.put({ key: META_KEYS.schemaVersion, value: DB_VERSION });
    metaStore.put({ key: META_KEYS.appVersion, value: APP_VERSION });
    await done;
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося підготувати початкові дані.'), error);
  }
}

// Читання всіх сховищ в одній транзакції — для резервної копії.
export async function readEverything() {
  const database = requireDb();
  try {
    const tx = database.transaction(ALL_STORES, 'readonly');
    const done = transactionDone(tx);
    const result = {};
    const requests = ALL_STORES.map((storeName) =>
      requestResult(tx.objectStore(storeName).getAll()).then((rows) => {
        result[storeName] = rows;
      })
    );
    await Promise.all(requests);
    await done;
    return result;
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося прочитати дані для резервної копії.'), error);
  }
}

// Повна заміна бази в одній транзакції. Якщо будь-який крок не вдасться,
// IndexedDB скасує всю транзакцію, і старі дані залишаться недоторканими.
export async function replaceEverything(data) {
  return replaceStores(ALL_STORES, data);
}

// Повне очищення всіх сховищ бази в одній транзакції.
export async function clearDatabase() {
  return replaceStores(ALL_STORES, {});
}

export function closeDatabase() {
  if (db) {
    db.onversionchange = null;
    db.close();
    db = null;
  }
  opening = null;
}

// Повне видалення бази IndexedDB для поточної адреси.
export async function deleteDatabaseCompletely() {
  if (!isIndexedDBSupported()) return;
  closeDatabase();
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    let settled = false;
    let blockedTimer = null;

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      if (blockedTimer) clearTimeout(blockedTimer);
      fn(arg);
    };

    request.onsuccess = () => finish(resolve);
    request.onerror = () =>
      finish(reject, new DatabaseError(describeError(request.error, 'Не вдалося видалити локальну базу.'), request.error));
    request.onblocked = () => {
      if (blockedTimer) return;
      blockedTimer = setTimeout(async () => {
        try {
          await openDatabase();
        } catch {
          // Ігноруємо помилку повторного відкриття.
        }
        finish(
          reject,
          new DatabaseError(
            'Видалення заблоковане іншою відкритою вкладкою. Закрийте інші вкладки з цією адресою та спробуйте ще раз.'
          )
        );
      }, 2500);
    };
  });
}

// Заміна лише вибраних сховищ в одній транзакції. Невибрані сховища залишаються без змін.
export async function replaceStores(storeNames, data) {
  const database = requireDb();
  const targets = [...new Set(storeNames)].filter((name) => ALL_STORES.includes(name));
  if (!targets.length) return;
  try {
    const tx = database.transaction(targets, 'readwrite');
    for (const storeName of targets) {
      const store = tx.objectStore(storeName);
      store.clear();
      const rows = Array.isArray(data[storeName]) ? data[storeName] : [];
      for (const row of rows) {
        store.put(row);
      }
    }
    await transactionDone(tx);
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    throw new DatabaseError(describeError(error, 'Не вдалося відновити дані з резервної копії.'), error);
  }
}

export async function getStorageStatus() {
  const status = {
    supported: isIndexedDBSupported(),
    persisted: false,
    persistSupported: Boolean(navigator.storage && navigator.storage.persist),
    quota: null,
    usage: null,
    usageDetails: null
  };
  try {
    if (navigator.storage?.persisted) status.persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      status.quota = Number.isFinite(estimate.quota) ? estimate.quota : null;
      status.usage = Number.isFinite(estimate.usage) ? estimate.usage : null;
      status.usageDetails = estimate.usageDetails || null;
    }
  } catch (error) {
    console.warn('Work Journal: не вдалося отримати стан сховища.', error);
  }
  return status;
}

export async function requestPersistentStorage() {
  if (!navigator.storage?.persist) return { supported: false, persisted: false };
  try {
    const persisted = await navigator.storage.persist();
    return { supported: true, persisted };
  } catch (error) {
    console.warn('Work Journal: запит постійного сховища не вдався.', error);
    return { supported: true, persisted: false, error: describeError(error, 'Запит не вдався.') };
  }
}
