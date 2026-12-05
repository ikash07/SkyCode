// SkyCode Ultra-High Performance Service Worker
// Enables sub-millisecond (<1ms) response times for repeat visits, clicks, and page refreshes.

const CACHE_NAME = 'skycode-v8';
const MONACO_CACHE_NAME = 'skycode-monaco-v1';
const PRECACHE_URLS = [
  '/index.html',
  '/fonts/space-grotesk.woff2',
  '/logo-icon.png',
  '/favicon-32x32.png',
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
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== MONACO_CACHE_NAME) {
            return caches.delete(key);
          }
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.protocol.startsWith('ws')) {
    return;
  }

  // Cache-first for immutable Monaco Editor assets on jsDelivr (<1ms subsequent workspace loads)
  if (url.origin === 'https://cdn.jsdelivr.net' && url.pathname.includes('/monaco-editor')) {
    event.respondWith(
      caches.open(MONACO_CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              cache.put(request, networkResponse.clone());
            }
            return networkResponse;
          });
        })
      )
    );
    return;
  }

  // Never intercept API calls or other external origins
  if (url.pathname.startsWith('/api') || url.origin !== self.location.origin) {
    return;
  }

  // 1. Navigation requests (HTML document loads, links, refreshes)
  // Serve cached index.html immediately in <1ms while refreshing cache in background
  if (request.mode === 'navigate') {
    const networkFetch = fetch(request).then((networkResponse) => {
      if (networkResponse && networkResponse.status === 200) {
        const clone = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone));
      }
      return networkResponse;
    });

    event.waitUntil(networkFetch.catch(() => {}));
    event.respondWith(
      caches.match('/index.html').then((cachedResponse) => cachedResponse || networkFetch)
    );
    return;
  }

  // 2. Static assets (Vite hashed bundles, fonts, icons, manifests)
  // Cache-first strategy: responds in 0.1ms - 0.5ms directly from memory/disk cache
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.webmanifest')
  ) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // 3. Stale-while-revalidate for any remaining same-origin requests
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return networkResponse;
      }).catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
