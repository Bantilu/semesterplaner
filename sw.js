/* Offline-Speicher der Web-App. VERSION setzt web-bauen.sh aus dem Inhalt aller Dateien. */
const VERSION = 'ea18e0c632', DATEIEN = ['./', 'index.html', 'style.css', 'kern.js', 'app.js', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open('semesterplaner-' + VERSION);
  await c.addAll(DATEIEN.map(d => new Request(d, { cache: 'reload' })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('semesterplaner-') && k !== 'semesterplaner-' + VERSION) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open('semesterplaner-' + VERSION);
    return await c.match(e.request, { ignoreSearch: true }) || (e.request.mode === 'navigate' && await c.match('index.html')) || fetch(e.request);
  })());
});
