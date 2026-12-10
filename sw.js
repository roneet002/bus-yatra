// App-shell cache for the GitHub Pages build. The whole game is static and offline, so one
// precache list plus a network-first-fallback-to-cache rule is enough. The Android WebView never
// registers this file: it loads dist/index.html from assets, which has no imports to cache.
const VERSION = 'busyatra-v1';
const SHELL = [
  'index.html',
  'css/app.css',
  'js/game.js',
  'js/level.js',
  'js/rng.js',
  'js/roster.js',
  'js/solve.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) =>
      // allSettled, because the PNGs only exist after `node tools/make-icons.mjs`.
      Promise.allSettled(SHELL.map((path) => cache.add(path)))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

// Network first while online, cache as the fallback so the game always opens.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(VERSION).then((cache) => cache.put(request, copy));
        return response;
      })
      .catch(() => caches.match(request).then((hit) => hit || caches.match('index.html')))
  );
});
