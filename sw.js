/* Service Worker：讓 App 沒網路也能開（只快取 App 本身，照片不會被存） */
const VERSION = 'v2';
const APP_CACHE = 'app-' + VERSION;
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP_CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== APP_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 先試網路（拿到最新版），沒網路就用快取
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request);
      if (res.ok) (await caches.open(APP_CACHE)).put(e.request, res.clone());
      return res;
    } catch (_) {
      return (await caches.match(e.request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
