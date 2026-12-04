/* MagicBooster — service worker: rende il sito installabile e apribile offline.
   File dell'app: rete prima, cache come riserva. Immagini Scryfall: cache prima.
   Le API (Scryfall, MTGJSON) non vengono messe in cache qui: ci pensa IndexedDB. */
const APP = 'magicbooster-app-v31', IMG = 'magicrandk-img-v1';
const SHELL = ['./', 'index.html', 'css/style.css', 'js/core.js', 'js/store.js', 'js/api.js', 'js/app.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', e => { e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== IMG).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin) {
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(APP).then(x => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  } else if (url.hostname === 'cards.scryfall.io' || url.hostname === 'svgs.scryfall.io') {
    e.respondWith(caches.open(IMG).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') c.put(e.request, r.clone());
      return r;
    }));
  }
});
