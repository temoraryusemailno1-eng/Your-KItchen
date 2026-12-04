/* Network-first service worker: always fresh when online, still opens when offline. */
const V = 'yk-v8';
const SHELL = ['./', 'index.html', 'css/app.css?v=4', 'js/core.js?v=3', 'js/helpers.js?v=3', 'js/lang-hi.js?v=3', 'js/lang-bn.js?v=3', 'js/lang-v107.js?v=3' , 'js/shell-extras.js?v=4', 'js/app.js?v=3', 'assets/splash.mp4', 'assets/offline.mp4', 'assets/maintenance.gif', 'assets/splash-poster.jpg', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return; // never touch Supabase / CDN / map tiles
  if (/\.mp4$/.test(r.url) && r.headers.get('range')) { // let videos play from the cache (needs 206 answers)
    e.respondWith(caches.match(r.url).then(async (m) => {
      if (!m) return fetch(r);
      const b = await m.arrayBuffer(), n = b.byteLength, g = /bytes=(\d*)-(\d*)/.exec(r.headers.get('range')) || [];
      const a = g[1] ? +g[1] : 0, z = g[2] ? Math.min(+g[2], n - 1) : n - 1;
      return new Response(b.slice(a, z + 1), { status: 206, headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${a}-${z}/${n}`, 'Content-Length': z - a + 1 } });
    }).catch(() => fetch(r)));
    return;
  }
  e.respondWith(
    fetch(r).then((res) => { const copy = res.clone(); caches.open(V).then((c) => c.put(r, copy)); return res; })
      .catch(() => caches.match(r).then((m) => m || caches.match('index.html')))
  );
});
