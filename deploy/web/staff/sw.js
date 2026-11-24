// Misty staff app service worker: the app shell works offline; map data is kept once downloaded.
// 1.11: map data (packs, tile index, elevation grid) lives in versioned 'misty-map-*' caches written and verified by the
// page. This worker never deletes them, so app and worker updates keep the map. Map files are served cache-first.
const SHELL = 'misty-shell-v14';
const CORE = ['./', 'index.html', 'leaflet.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'misty-uphill.js', '../shared/guest-sketch.js', '../shared/install-help.js', '../shared/map-loading.js', '../shared/obs-match.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('misty-shell') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
async function fromMap(url) {
  const ks = (await caches.keys()).filter(k => k.startsWith('misty-map') && k !== 'misty-map-partial').reverse();
  for (const k of ks) { const hit = await (await caches.open(k)).match(url, {ignoreSearch: true}); if (hit) return hit; }
  return null;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin && u.pathname.startsWith('/api/')) return;                 // API: network only
  if (u.origin === location.origin && u.pathname.startsWith('/tiles/')) return;                  // 1.21 single tiles: straight to the network (the HTTP cache keeps them)
  if (u.origin === location.origin && /\/staff\/(tiles|dem)\//.test(u.pathname)) {               // map data: cache first
    if (u.searchParams.has('dl')) return;                                                         // the page's own verified download
    e.respondWith(fromMap(u.origin + u.pathname).then(hit => hit || fetch(e.request)));
    return;
  }
  if (u.origin === location.origin) {                                                              // shell: network first, cache fallback
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cl = r.clone(); caches.open(SHELL).then(c => c.put(e.request, cl)); } return r; })
      .catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('index.html'))));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {                                      // fonts: cache first
    e.respondWith(caches.open(SHELL).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; })));
  }
});
