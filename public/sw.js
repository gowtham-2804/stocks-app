/*
 * StockPilot AI service worker — offline app shell.
 *
 * Strategy:
 *   - network-first for same-origin GET requests (fresh code when online,
 *     cached copy when offline);
 *   - /api/* is NEVER cached (market data must always be live);
 *   - cross-origin requests are left to the browser.
 *
 * Bump VERSION whenever the shell changes to invalidate old caches.
 */

const VERSION = 'sp-shell-v6';
const SHELL_CACHE = `sp-${VERSION}`;
const SHELL = [
  '/',
  '/index.html',
  '/css/styles.css',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-maskable.svg',
  '/js/app.js',
  '/js/api.js',
  '/js/ai-engine.js',
  '/js/alerts.js',
  '/js/backup.js',
  '/js/chart.js',
  '/js/chime.js',
  '/js/compare.js',
  '/js/csv.js',
  '/js/drawer.js',
  '/js/risk.js',
  '/js/sentiment.js',
  '/js/views.js',
  '/shared/format.js',
  '/shared/holidays.js',
  '/shared/session.js',
  '/shared/universe.js',
  '/shared/yahoo.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: 'reload' }));
          } catch {
            /* one missing optional asset must not break the install */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith('sp-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // market data stays network-only

  event.respondWith(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        if (req.mode === 'navigate') {
          const shell = (await cache.match('/index.html')) || (await cache.match('/'));
          if (shell) return shell;
        }
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        throw err;
      }
    })(),
  );
});