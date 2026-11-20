// Misty staff app service worker: app shell works offline; map packs are kept once downloaded.
const SHELL = 'misty-shell-v3', MAP = 'misty-map';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'tiles/index.json', 'misty-uphill.js', '../shared/guest-sketch.js', 'dem/blackcomb-dem.json', 'dem/blackcomb-dem.bin'];
self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('misty-shell') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin && u.pathname.startsWith('/api/')) return;           // API: network only
  if (u.origin === location.origin && /\/tiles\/p[^/]*\.jpg$/.test(u.pathname)) {          // map packs: cache first
    e.respondWith(caches.open(MAP).then(async c => {
      const key = 'tiles/' + u.pathname.split('/').pop();
      const hit = await c.match(key); if (hit) return hit;
      const r = await fetch(e.request); if (r.ok) c.put(key, r.clone()); return r;
    }));
    return;
  }
  if (u.origin === location.origin) {                                                        // shell: network first, cache fallback
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cl = r.clone(); caches.open(SHELL).then(c => c.put(e.request, cl)); } return r; })
      .catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('index.html'))));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {                                // fonts: cache first
    e.respondWith(caches.open(SHELL).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; })));
  }
});
