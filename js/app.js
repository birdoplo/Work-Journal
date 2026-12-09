// Точка входу: запуск локальної бази, оболонка застосунку, навігація,
// службові повідомлення та оновлення PWA.

import {
  APP_VERSION,
  BACKUP_REMINDER_DAYS,
  META_KEYS
} from './constants.js';
import {
  ensureDefaults,
  getStorageStatus,
  openDatabase,
  requestPersistentStorage,
  setMetaValue
} from './db.js';
import { state, loadState } from './state.js';
import { renderEntryForm, disposeEntryForm, isEntryFormDirty } from './form.js';
import { renderJournal } from './journal.js';
import { renderExport } from './export.js';
import { renderSettings } from './settings.js';
import { renderDataSection } from './backup.js';
import {
  alertDialog,
  confirmDialog,
  icon,
  toast
} from './ui.js';
import {
  daysSince,
  displayDate,
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatNumber,
  pluralize,
  todayISO
} from './util.js';

let lastHash = '#/new';
let currentRoute = null;
let deferredInstallPrompt = null;
let updateRequested = false;
let updateWorker = null;
let hashDialogOpen = false;

const ROUTE_META = {
  new: { eyebrow: 'Щоденний журнал', title: 'Новий запис', nav: 'new' },
  journal: { eyebrow: 'Усі записи', title: 'Журнал', nav: 'journal' },
  export: { eyebrow: 'Microsoft Excel 365', title: 'Експорт', nav: 'export' },
  settings: { eyebrow: 'Довідники та форма', title: 'Довідники', nav: 'settings' },
  data: { eyebrow: 'Система і дані', title: 'Керування даними', nav: 'data' },
  edit: { eyebrow: 'Редагування', title: 'Запис журналу', nav: 'journal' },
  copy: { eyebrow: 'Дублювання', title: 'Копія запису', nav: 'journal' }
};

function navHtml(active) {
  const count = state.entries.length;
  return `
    <a class="nav-link${active === 'new' ? ' is-active' : ''}" href="#/new" data-nav="new">
      ${icon('plus')}<span>Новий запис</span>
    </a>
    <a class="nav-link${active === 'journal' ? ' is-active' : ''}" href="#/journal" data-nav="journal">
      ${icon('journal')}<span>Журнал</span>
      ${count ? `<span class="nav-badge">${formatNumber(count)}</span>` : ''}
    </a>
    <a class="nav-link${active === 'export' ? ' is-active' : ''}" href="#/export" data-nav="export">
      ${icon('excel')}<span>Експорт в Excel</span>
    </a>
    <a class="nav-link${active === 'settings' ? ' is-active' : ''}" href="#/settings/columns" data-nav="settings">
      ${icon('dictionaries')}<span>Довідники</span>
    </a>
  `;
}

function refreshSidebar() {
  const activeNav = currentRoute?.nav || 'new';
  const nav = document.getElementById('side-nav');
  if (nav) nav.innerHTML = navHtml(activeNav);
  document.getElementById('sidebar-data-link')?.classList.toggle('is-active', activeNav === 'data');
}

const SIDEBAR_STORAGE_KEY = 'workjournal:sidebar-collapsed';

function readSidebarCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveSidebarCollapsed(collapsed) {
  try {
    if (collapsed) localStorage.setItem(SIDEBAR_STORAGE_KEY, '1');
    else localStorage.removeItem(SIDEBAR_STORAGE_KEY);
  } catch {
    // Ігноруємо помилки доступу до localStorage.
  }
}

function isMobileViewport() {
  return window.matchMedia?.('(max-width: 980px)')?.matches ?? false;
}

function buildShell() {
  const app = document.getElementById('app');
  const collapsed = readSidebarCollapsed();
  app.innerHTML = `
    <div class="app-shell${collapsed ? ' is-sidebar-collapsed' : ''}" id="app-shell">
      <aside class="sidebar" id="sidebar" aria-label="Бічна навігація">
        <div class="sidebar-head">
          <a class="brand" href="#/new" aria-label="Work Journal — новий запис">
            <span class="brand-mark">${icon('journal')}</span>
            <span class="brand-text">
              <strong>Work Journal</strong>
              <small>Журнал ремонтів</small>
            </span>
          </a>
          <button type="button" class="icon-button sidebar-close" id="sidebar-close" title="Приховати меню" aria-label="Закрити меню">×</button>
        </div>
        <nav class="side-nav" id="side-nav" aria-label="Основна навігація"></nav>
        <div class="sidebar-spacer"></div>
        <div class="sidebar-foot">
          <span class="version">v${escapeHtml(APP_VERSION)}</span>
          <a
            class="sidebar-gear"
            id="sidebar-data-link"
            href="#/data/storage"
            data-nav="data"
            title="Керування даними: сховище та резервні копії"
            aria-label="Керування даними: сховище та резервні копії"
          >${icon('settings')}</a>
        </div>
      </aside>

      <div class="workspace">
        <header class="topbar">
          <button type="button" class="icon-button menu-toggle" id="menu-toggle" title="Відкрити меню" aria-label="Відкрити меню" aria-controls="sidebar" aria-expanded="${!isMobileViewport() && !collapsed ? 'true' : 'false'}">
            ${icon('list')}
          </button>
          <div class="topbar-context">
            <span class="topbar-eyebrow" id="topbar-eyebrow">Work Journal</span>
            <strong class="topbar-title" id="topbar-title">Новий запис</strong>
          </div>
          <div class="topbar-actions">
            <span class="online-chip" id="online-chip" title="Стан мережі">
              <span class="dot" aria-hidden="true"></span><span id="online-text">Дані локально</span>
            </span>
            <button type="button" class="btn btn-secondary btn-small" id="install-button" hidden>
              ${icon('download')} <span class="hide-sm">Встановити</span>
            </button>
            <a class="btn btn-primary btn-small" href="#/new">${icon('plus')} <span class="hide-sm">Новий</span> запис</a>
          </div>
        </header>

        <div class="global-banners" id="global-banners"></div>
        <main class="main" id="main" tabindex="-1"></main>
        <footer class="app-footer">
          Work Journal ${escapeHtml(APP_VERSION)} · дані зберігаються лише на цьому комп’ютері
        </footer>
      </div>

      <div class="scrim" id="scrim" hidden></div>
    </div>
  `;
  refreshSidebar();
  setupShellEvents();
}

function setupShellEvents() {
  const shell = document.getElementById('app-shell');
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('scrim');
  const menuToggle = document.getElementById('menu-toggle');
  const closeButton = document.getElementById('sidebar-close');

  const syncAriaExpanded = () => {
    const expanded = isMobileViewport()
      ? sidebar.classList.contains('is-open')
      : !shell.classList.contains('is-sidebar-collapsed');
    menuToggle?.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  };

  const openMenu = () => {
    if (isMobileViewport()) {
      sidebar.classList.add('is-open');
      scrim.hidden = false;
    } else {
      shell.classList.remove('is-sidebar-collapsed');
      saveSidebarCollapsed(false);
    }
    syncAriaExpanded();
  };
  const closeMenu = () => {
    if (isMobileViewport()) {
      closeMobileMenu();
    } else {
      shell.classList.add('is-sidebar-collapsed');
      saveSidebarCollapsed(true);
    }
    syncAriaExpanded();
  };

  menuToggle?.addEventListener('click', openMenu);
  closeButton?.addEventListener('click', closeMenu);
  scrim?.addEventListener('click', closeMenu);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isMobileViewport() && sidebar.classList.contains('is-open')) {
      closeMobileMenu();
    }
  });
  document.addEventListener('click', (event) => {
    if (isMobileViewport() && event.target.closest('a[href^="#"]')) closeMobileMenu();
  });
  window.addEventListener('resize', syncAriaExpanded);
  window.addEventListener('workjournal:data-changed', () => {
    refreshSidebar();
    renderBanners();
  });
  window.addEventListener('workjournal:meta-changed', () => {
    refreshSidebar();
    renderBanners();
  });
}

function closeMobileMenu() {
  document.getElementById('sidebar')?.classList.remove('is-open');
  const scrim = document.getElementById('scrim');
  if (scrim) scrim.hidden = true;
  if (isMobileViewport()) {
    document.getElementById('menu-toggle')?.setAttribute('aria-expanded', 'false');
  }
}

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const parts = raw
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  const name = parts[0] || 'new';

  if (name === 'settings') {
    if (parts[1] === 'storage') {
      return { name: 'data', section: 'storage', nav: 'data', canonicalHash: '#/data/storage' };
    }
    return {
      name: 'settings',
      section: parts[1] || 'columns',
      sub: parts[2] || '',
      nav: 'settings'
    };
  }
  if (name === 'backup') {
    return { name: 'data', section: 'backup', nav: 'data', canonicalHash: '#/data/backup' };
  }
  if (name === 'data') {
    const section = parts[1] === 'backup' ? 'backup' : 'storage';
    return {
      name: 'data',
      section,
      nav: 'data',
      canonicalHash: parts[1] === section ? '' : `#/data/${section}`
    };
  }
  if (name === 'edit' || name === 'copy') {
    return { name, id: parts[1] || '', nav: 'journal' };
  }
  if (name === 'journal' || name === 'export' || name === 'new') {
    return { name, nav: name };
  }
  return { name: 'new', nav: 'new' };
}

function setTopbar(routeInfo) {
  const meta = ROUTE_META[routeInfo.name] || ROUTE_META.new;
  const eyebrow = document.getElementById('topbar-eyebrow');
  const title = document.getElementById('topbar-title');
  if (eyebrow) eyebrow.textContent = meta.eyebrow;
  if (title) title.textContent = meta.title;
  document.title = `${meta.title} — Work Journal`;
  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.nav === meta.nav);
  });
}

function renderBanners() {
  const box = document.getElementById('global-banners');
  if (!box) return;
  const routeName = currentRoute?.name;
  const hiddenHere = routeName === 'data';
  if (hiddenHere || !state.entries.length) {
    box.innerHTML = '';
    return;
  }

  const lastBackup = state.meta.lastBackupAt;
  const days = daysSince(lastBackup);
  const snoozedUntil = state.meta[META_KEYS.backupSnoozeUntil];
  const snoozed = snoozedUntil && String(snoozedUntil) >= todayISO();
  const overdue = !lastBackup || (days !== null && days >= BACKUP_REMINDER_DAYS);
  if (!overdue || snoozed) {
    box.innerHTML = '';
    return;
  }

  const title = lastBackup ? 'Час оновити резервну копію' : 'Резервна копія ще не створювалася';
  const text = lastBackup
    ? `Остання копія: ${formatDateTime(lastBackup)}${days !== null ? ` · ${formatNumber(days)} ${pluralize(days, 'день', 'дні', 'днів')} тому` : ''}.`
    : 'Один JSON-файл збереже всі записи, довідники та налаштування.';

  box.innerHTML = `
    <div class="reminder-banner">
      <span class="reminder-icon" aria-hidden="true">!</span>
      <div class="reminder-copy">
        <strong>${escapeHtml(title)}</strong>
        <span>${escapeHtml(text)}</span>
      </div>
      <div class="reminder-actions">
        <a class="btn btn-primary btn-small" href="#/data/backup">Створити копію</a>
        <button type="button" class="btn btn-ghost btn-small" id="backup-snooze">Пізніше</button>
      </div>
    </div>
  `;
  document.getElementById('backup-snooze')?.addEventListener('click', async () => {
    try {
      await setMetaValue(META_KEYS.backupSnoozeUntil, todayISO());
      state.meta[META_KEYS.backupSnoozeUntil] = todayISO();
      renderBanners();
    } catch (error) {
      toast(error.message || 'Не вдалося відкласти нагадування.', 'error');
    }
  });
}

function renderRouteError(main, error) {
  main.innerHTML = `
    <div class="card empty-state">
      <div class="empty-icon">${icon('alert')}</div>
      <h2>Не вдалося відкрити розділ</h2>
      <p>${escapeHtml(error.message || 'Сталася непередбачена помилка.')}</p>
      <div class="empty-actions">
        <button type="button" class="btn btn-secondary" id="route-retry">Спробувати ще раз</button>
        <a class="btn btn-primary" href="#/journal">До журналу</a>
      </div>
    </div>
  `;
  document.getElementById('route-retry')?.addEventListener('click', () => route());
}

function route() {
  const routeInfo = parseRoute();
  if (routeInfo.canonicalHash && location.hash !== routeInfo.canonicalHash) {
    history.replaceState(null, '', routeInfo.canonicalHash);
    lastHash = routeInfo.canonicalHash;
  }
  currentRoute = routeInfo;
  closeMobileMenu();
  setTopbar(routeInfo);

  if (!['new', 'edit', 'copy'].includes(routeInfo.name)) disposeEntryForm();

  refreshSidebar();
  renderBanners();

  const main = document.getElementById('main');
  if (!main) return;
  main.innerHTML = '';
  let resetScrollTop = true;

  try {
    if (routeInfo.name === 'journal') {
      renderJournal(main);
    } else if (routeInfo.name === 'export') {
      renderExport(main);
    } else if (routeInfo.name === 'data') {
      renderDataSection(main, routeInfo.section);
    } else if (routeInfo.name === 'settings') {
      renderSettings(main, routeInfo.section, routeInfo.sub);
    } else if (routeInfo.name === 'edit' || routeInfo.name === 'copy') {
      const entry = state.entries.find((row) => row.id === routeInfo.id);
      if (!entry) {
        toast('Запис не знайдено. Можливо, його вже видалено.', 'warning');
        history.replaceState(null, '', '#/journal');
        lastHash = '#/journal';
        route();
        return;
      }
      renderEntryForm(main, { entry, copy: routeInfo.name === 'copy' });
    } else {
      renderEntryForm(main);
      resetScrollTop = false;
    }
  } catch (error) {
    console.error('Work Journal: помилка відображення розділу.', error);
    renderRouteError(main, error);
    resetScrollTop = true;
  }

  if (resetScrollTop) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function setupRouting() {
  if (!location.hash) history.replaceState(null, '', '#/new');
  lastHash = location.hash || '#/new';

  window.addEventListener('hashchange', async () => {
    const target = location.hash || '#/new';
    if (target === lastHash) return;

    if (isEntryFormDirty()) {
      if (hashDialogOpen) return;
      hashDialogOpen = true;
      const confirmed = await confirmDialog({
        title: 'Залишити незаповнену форму?',
        message: 'У формі є незбережені дані. Якщо перейти далі, їх буде втрачено.',
        confirmLabel: 'Перейти без збереження',
        cancelLabel: 'Повернутися до форми',
        danger: true
      });
      hashDialogOpen = false;
      if (!confirmed) {
        history.replaceState(null, '', lastHash);
        return;
      }
    }

    lastHash = target;
    route();
  });

  route();
}

async function maybeShowFirstRunNotice() {
  if (state.meta[META_KEYS.firstRunNoticeShown]) return;
  const status = await getStorageStatus();
  const persistedText = status.persisted
    ? 'Надано — браузер не повинен очищати дані автоматично'
    : status.persistSupported
      ? 'Не надано — браузер може очистити дані при нестачі місця'
      : 'Не підтримується цим браузером';
  const used = status.usage !== null ? formatBytes(status.usage) : '—';
  const quota = status.quota !== null ? formatBytes(status.quota) : '—';

  await alertDialog({
    title: 'Локальна база готова',
    body: `
      <div class="first-run-grid">
        <div><span>IndexedDB</span><strong>${status.supported ? 'Працює' : 'Недоступно'}</strong></div>
        <div><span>Постійне сховище</span><strong>${escapeHtml(persistedText)}</strong></div>
        <div><span>Використано</span><strong>${escapeHtml(used)}</strong></div>
        <div><span>Доступно</span><strong>${escapeHtml(quota)}</strong></div>
      </div>
      <p>Усі записи зберігаються лише в цьому браузері на цьому комп’ютері. Дані не надсилаються в інтернет.</p>
      <p class="field-hint">Не очищайте дані сайту в браузері. Для захисту від втрати даних створюйте резервні копії в розділі «Резервні копії».</p>
    `,
    confirmLabel: 'Почати роботу'
  });

  try {
    await setMetaValue(META_KEYS.firstRunNoticeShown, true);
    state.meta[META_KEYS.firstRunNoticeShown] = true;
  } catch (error) {
    console.warn('Work Journal: не вдалося зберегти відмітку першого запуску.', error);
  }
}

function updateOnlineStatus() {
  const chip = document.getElementById('online-chip');
  const text = document.getElementById('online-text');
  if (!chip || !text) return;
  const online = navigator.onLine;
  chip.classList.toggle('is-offline', !online);
  text.textContent = online ? 'Дані локально' : 'Немає мережі';
  chip.title = online
    ? 'Програма працює з локальною базою. Інтернет не потрібен.'
    : 'Мережа відсутня, але журнал продовжує працювати офлайн.';
}

function setupOnlineStatus() {
  updateOnlineStatus();
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
}

function setupInstallPrompt() {
  const button = document.getElementById('install-button');
  if (!button) return;
  const standalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
  if (standalone) button.hidden = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    button.hidden = false;
  });
  button.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch {
      // Користувач закрив системне вікно — це нормально.
    }
    deferredInstallPrompt = null;
    button.hidden = true;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    button.hidden = true;
    toast('Work Journal встановлено. Тепер програму можна відкривати з робочого столу.', 'success');
  });
}

function showUpdateBanner(worker) {
  if (!worker) return;
  updateWorker = worker;
  let banner = document.getElementById('update-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'update-banner';
    banner.className = 'update-banner';
    banner.innerHTML = `
      <span class="update-icon" aria-hidden="true">↓</span>
      <div class="update-copy">
        <strong>Доступна нова версія</strong>
        <span>Оновіться, щоб отримати виправлення. Дані журналу залишаться на місці.</span>
      </div>
      <button type="button" class="btn btn-primary btn-small" id="update-now">Оновити</button>
    `;
    document.body.appendChild(banner);
    document.getElementById('update-now')?.addEventListener('click', (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = 'Оновлення…';
      updateRequested = true;
      updateWorker?.postMessage({ type: 'SKIP_WAITING' });
    });
  }
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;

  navigator.serviceWorker
    .register('./service-worker.js')
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(registration.waiting);
      }
      registration.addEventListener('updatefound', () => {
        const newWorker = registration.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(newWorker);
          }
        });
      });
      window.setInterval(() => registration.update().catch(() => {}), 60 * 60 * 1000);
    })
    .catch((error) => {
      console.warn('Work Journal: service worker не зареєстровано.', error);
    });

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateRequested) location.reload();
  });
}

function showFatal(error) {
  document.getElementById('boot-screen')?.remove();
  const app = document.getElementById('app');
  if (!app) return;
  app.hidden = false;
  app.innerHTML = `
    <div class="fatal-screen">
      <div class="card fatal-card">
        <div class="empty-icon">${icon('alert')}</div>
        <h1>Не вдалося запустити локальну базу</h1>
        <p>${escapeHtml(error?.message || 'Сталася непередбачена помилка.')}</p>
        <div class="alert alert-warning">
          ${icon('info')}
          <div>Перевірте, що відкрито актуальну версію в Chrome або Edge і що браузер не блокує локальне сховище. Дані на диску не змінюються.</div>
        </div>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" id="retry-boot">Спробувати ще раз</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('retry-boot')?.addEventListener('click', () => location.reload());
  console.error('Work Journal: критична помилка запуску.', error);
}

async function boot() {
  try {
    await openDatabase();
    await ensureDefaults();
    await loadState();

    if (!state.meta[META_KEYS.persistRequested]) {
      try {
        await requestPersistentStorage();
        await setMetaValue(META_KEYS.persistRequested, true);
        state.meta[META_KEYS.persistRequested] = true;
      } catch (error) {
        console.warn('Work Journal: запит постійного сховища не вдався.', error);
      }
    }

    document.getElementById('boot-screen')?.remove();
    const app = document.getElementById('app');
    app.hidden = false;
    buildShell();
    setupOnlineStatus();
    setupInstallPrompt();
    setupServiceWorker();
    setupRouting();
    maybeShowFirstRunNotice().catch((error) => {
      console.warn('Work Journal: не вдалося показати повідомлення першого запуску.', error);
    });
  } catch (error) {
    showFatal(error);
  }
}

document.addEventListener('DOMContentLoaded', boot);
