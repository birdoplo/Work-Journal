// Загальні помічники: дати, тривалості, безпечний текст, завантаження файлів.

export function uid() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function escapeAttr(value) {
  return escapeHtml(value);
}

export function stripControlChars(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

export function singleLine(value) {
  return stripControlChars(value)
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/[ \u00A0]{2,}/g, ' ')
    .trim();
}

export function cleanMultiline(value) {
  return stripControlChars(value).replace(/\r\n?/g, '\n').trim();
}

export function collapseSpaces(value) {
  return singleLine(value);
}

export function truncate(value, max = 120) {
  const text = String(value ?? '');
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function todayISO(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function isValidISODate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

export function displayDate(iso) {
  if (!isValidISODate(iso)) return '';
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

export function displayDateFromDate(date) {
  return displayDate(todayISO(date));
}

export function weekdayName(iso) {
  if (!isValidISODate(iso)) return '';
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return new Intl.DateTimeFormat('uk-UA', { weekday: 'long' }).format(date);
}

export function addDaysISO(iso, days) {
  if (!isValidISODate(iso)) return iso;
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, month - 1, day + days);
  return todayISO(date);
}

export function daysSince(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor((Date.now() - date.getTime()) / 86400000);
}

export function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} Б`;
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[index]}`;
}

export function formatNumber(value) {
  return new Intl.NumberFormat('uk-UA').format(Number(value) || 0);
}

export function pluralize(count, one, few, many) {
  const n = Math.abs(Number(count)) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return many;
  if (n1 > 1 && n1 < 5) return few;
  if (n1 === 1) return one;
  return many;
}

export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(rest)}`;
}

export function durationParts(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return {
    hours: Math.floor(seconds / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60
  };
}

export function secondsFromParts(hours, minutes, seconds) {
  const h = Math.max(0, Math.floor(Number(hours) || 0));
  const m = Math.max(0, Math.floor(Number(minutes) || 0));
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return h * 3600 + m * 60 + s;
}

export function validateDurationParts(hours, minutes, seconds) {
  const h = Number(hours);
  const m = Number(minutes);
  const s = Number(seconds);
  if (![h, m, s].every((value) => Number.isInteger(value) && value >= 0)) {
    return 'Вкажіть цілі невід’ємні числа годин, хвилин і секунд.';
  }
  if (h > 999999) return 'Кількість годин завелика.';
  if (m > 59 || s > 59) return 'Хвилини та секунди мають бути від 0 до 59.';
  return null;
}

export function compareText(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), 'uk', {
    sensitivity: 'base',
    numeric: true
  });
}

export function sortBy(items, selector) {
  return [...items].sort((a, b) => compareText(selector(a), selector(b)));
}

export function uniqueBy(items, selector) {
  const seen = new Set();
  return items.filter((item) => {
    const key = selector(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function groupBy(items, selector) {
  const map = new Map();
  for (const item of items) {
    const key = selector(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

export function entryCreatedSort(a, b) {
  const created = String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
  if (created !== 0) return created;
  return String(a.id ?? '').localeCompare(String(b.id ?? ''));
}

// Нумерація всередині кожного дня: 1, 2, 3… за часом створення запису.
export function buildSequenceMap(entries) {
  const result = new Map();
  const byDate = groupBy(entries, (entry) => entry.repairDate);
  for (const dayEntries of byDate.values()) {
    [...dayEntries].sort(entryCreatedSort).forEach((entry, index) => {
      result.set(entry.id, index + 1);
    });
  }
  return result;
}

export function joinList(selected, custom) {
  const values = [];
  for (const item of selected || []) {
    const text = singleLine(item?.text ?? item);
    if (text) values.push(text);
  }
  const customText = singleLine(custom);
  if (customText) values.push(customText);
  return uniqueBy(values, (value) => value.toLocaleLowerCase('uk')).join('; ');
}

export function listValues(selected, custom) {
  const values = [];
  for (const item of selected || []) {
    const text = singleLine(item?.text ?? item);
    if (text) values.push(text);
  }
  const customText = singleLine(custom);
  if (customText) values.push(customText);
  return uniqueBy(values, (value) => value.toLocaleLowerCase('uk'));
}

// Захист від виконання тексту як формули у звичайному TSV.
export function excelGuard(value) {
  const text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) return `'${text}`;
  return text;
}

export function tsvCell(value) {
  const text = excelGuard(singleLine(value));
  // Якщо поле починається з лапки, Excel входить у режим RFC-лапок для TSV;
  // екранування зберігає лапки як текст і не ламає колонки та наступні рядки.
  if (text.startsWith('"')) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function buildTsv(rows) {
  return rows.map((row) => row.map(tsvCell).join('\t')).join('\r\n');
}

export function debounce(fn, delay = 250) {
  let timer = null;
  return function debounced(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function downloadText(filename, text, type = 'text/plain;charset=utf-8') {
  downloadBlob(filename, new Blob([text], { type }));
}

export function safeFilePart(value) {
  return String(value ?? '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 80);
}

export function isTextLike(value) {
  return typeof value === 'string';
}

export function asArray(value) {
  return Array.isArray(value) ? value : [];
}

export function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function normalizeKey(value) {
  return singleLine(value).toLocaleLowerCase('uk');
}
