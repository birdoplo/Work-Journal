// Service worker Work Journal: офлайн-кеш оболонки та безпечне оновлення.
// IndexedDB, де зберігається журнал, цей файл не торкається.

const CACHE_PREFIX = 'work-journal-';
const CACHE_NAME = `${CACHE_PREFIX}1.0.35`;
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/constants.js',
  './js/util.js',
  './js/db.js',
  './js/state.js',
  './js/ui.js',
  './js/form.js',
  './js/journal.js',
  './js/export.js',
  './js/settings.js',
  './js/backup.js',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        PRECACHE.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      );
      const failed = results
        .map((result, index) => ({ result, url: PRECACHE[index] }))
        .filter((entry) => entry.result.status === 'rejected');
      if (failed.length) {
        console.warn(
          'Work Journal: частину файлів не вдалося закешувати.',
          failed.map((entry) => entry.url)
        );
      }
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    // Чорновики з drafts/ не є частиною застосунку — віддаємо їх із мережі.
    if (url.pathname.includes('/drafts/')) return;
    event.respondWith(
      caches.match('./index.html').then((cached) => {
        if (cached) return cached;
        return caches.match('./').then((rootCached) => rootCached || fetch(request));
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
