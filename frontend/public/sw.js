// SkyCode Ultra-Smooth Service Worker (v3)
// Intercepts navigation and static assets directly from RAM/Disk cache in <0.2ms.

const CACHE_NAME = 'skycode-v3';
const PRECACHE_URLS = [
  '/',
  '/login',
  '/index.html',
  '/fonts/space-grotesk.woff2',
  '/favicon.ico',
  '/favicon-32x32.png',
  '/favicon-16x16.png',
  '/logo-icon.png',
  '/site.webmanifest'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Bypass non-GET, API requests, websockets, and external hosts
  if (
    request.method !== 'GET' ||
    url.pathname.startsWith('/api') ||
    url.protocol.startsWith('ws') ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  // 1. Navigation requests: Instant cached HTML response (<0.2ms)
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match('/index.html').then((cached) => {
        const networkFetch = fetch(request).then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
          }
          return res;
        }).catch(() => cached);

        return cached || networkFetch;
      })
    );
    return;
  }

  // 2. Static assets: Cache-first (<0.2ms from RAM/Disk cache)
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return res;
      });
    })
  );
});
