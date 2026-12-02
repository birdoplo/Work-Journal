// Work Journal — сталі налаштування застосунку.
// Внутрішні ключі полів не змінюються, навіть якщо користувач перейменує
// заголовки стовпчиків у налаштуваннях.

export const APP_VERSION = '1.0.0';
export const DB_NAME = 'work-journal';
export const DB_VERSION = 1;

export const STORES = {
  entries: 'entries',
  equipment: 'equipment',
  inventories: 'inventories',
  locations: 'locations',
  serviceTypes: 'serviceTypes',
  faultTemplates: 'faultTemplates',
  workTemplates: 'workTemplates',
  materialTemplates: 'materialTemplates',
  noteTemplates: 'noteTemplates',
  settings: 'settings',
  meta: 'meta'
};

export const ALL_STORES = Object.values(STORES);

export const COLUMNS = [
  { key: 'seq', defaultLabel: '№' },
  { key: 'brokenDate', defaultLabel: 'Дата поломки' },
  { key: 'repairDate', defaultLabel: 'Дата ремонту' },
  { key: 'equipment', defaultLabel: 'Найменування обладнання' },
  { key: 'inventory', defaultLabel: 'Інвентарний' },
  { key: 'location', defaultLabel: 'Локація' },
  { key: 'serviceType', defaultLabel: 'Вид обслуговування' },
  { key: 'faults', defaultLabel: 'Опис несправності' },
  { key: 'works', defaultLabel: 'Перелік виконаних робіт' },
  { key: 'materials', defaultLabel: 'Використані матеріали/запчастини' },
  { key: 'responsible', defaultLabel: 'Відповідальний за виконані роботи' },
  { key: 'notes', defaultLabel: 'Примітки' },
  { key: 'downtime', defaultLabel: 'Простій' },
  { key: 'workTime', defaultLabel: 'Час виконання рем.' }
];

export const DEFAULT_COLUMN_LABELS = COLUMNS.map((column) => column.defaultLabel);

// Чотири роди шаблонів, прив'язаних до обладнання.
// store — сховище IndexedDB, formKey — масив у записі журналу,
// customKey — поле власного тексту в записі.
export const TEMPLATE_KINDS = {
  fault: {
    store: STORES.faultTemplates,
    formKey: 'faults',
    customKey: 'faultCustom',
    title: 'Опис несправності',
    singular: 'несправність',
    short: 'Несправності'
  },
  work: {
    store: STORES.workTemplates,
    formKey: 'works',
    customKey: 'workCustom',
    title: 'Перелік виконаних робіт',
    singular: 'роботу',
    short: 'Виконані роботи'
  },
  material: {
    store: STORES.materialTemplates,
    formKey: 'materials',
    customKey: 'materialCustom',
    title: 'Використані матеріали/запчастини',
    singular: 'матеріал',
    short: 'Матеріали'
  },
  note: {
    store: STORES.noteTemplates,
    formKey: 'notes',
    customKey: 'noteCustom',
    title: 'Примітки',
    singular: 'примітку',
    short: 'Примітки'
  }
};

export const TEMPLATE_KIND_ORDER = ['fault', 'work', 'material', 'note'];

export const DICTIONARY_CONFIG = {
  equipment: {
    store: STORES.equipment,
    stateKey: 'equipment',
    field: 'name',
    title: 'Обладнання',
    singular: 'обладнання',
    placeholder: 'Наприклад: ST3',
    hasDefault: false
  },
  inventories: {
    store: STORES.inventories,
    stateKey: 'inventories',
    field: 'value',
    title: 'Інвентарні номери',
    singular: 'інвентарний номер',
    placeholder: 'Наприклад: 00123',
    hasDefault: false
  },
  locations: {
    store: STORES.locations,
    stateKey: 'locations',
    field: 'name',
    title: 'Локації',
    singular: 'локацію',
    placeholder: 'Наприклад: Цех №1',
    hasDefault: true
  },
  serviceTypes: {
    store: STORES.serviceTypes,
    stateKey: 'serviceTypes',
    field: 'name',
    title: 'Види обслуговування',
    singular: 'вид обслуговування',
    placeholder: 'Наприклад: Поточний ремонт',
    hasDefault: true
  }
};

export const DEFAULT_SERVICE_TYPES = [
  { name: 'Поточний ремонт', isDefault: true },
  { name: 'Планове технічне обслуговування', isDefault: false },
  { name: 'Позаплановий ремонт', isDefault: false },
  { name: 'Діагностика', isDefault: false },
  { name: 'Модернізація', isDefault: false }
];

export const SETTINGS_KEYS = {
  columns: 'columns',
  responsibleName: 'responsibleName'
};

export const META_KEYS = {
  schemaVersion: 'schemaVersion',
  appVersion: 'appVersion',
  createdAt: 'createdAt',
  initialized: 'initialized',
  persistRequested: 'persistRequested',
  firstRunNoticeShown: 'firstRunNoticeShown',
  backupSnoozeUntil: 'backupSnoozeUntil',
  lastBackupAt: 'lastBackupAt',
  lastRestoreAt: 'lastRestoreAt'
};

export const BACKUP_FORMAT = 'work-journal-backup';
export const BACKUP_REMINDER_DAYS = 7;
