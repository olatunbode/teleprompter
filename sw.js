/* Minimal service worker: network-first for everything, cache only as offline fallback.
   Because the network is always tried first, new versions are picked up immediately. */
var CACHE = 'teleprompter-v1';
var SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json',
  'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).catch(function () {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never touch blob:/media range requests.
  if (req.headers.has('range')) return;

  event.respondWith(
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        var fallback = req.mode === 'navigate' ? caches.match('index.html') : Promise.resolve(undefined);
        return fallback.then(function (f) {
          return f || new Response('Offline', { status: 503, statusText: 'Offline' });
        });
      });
    })
  );
});
