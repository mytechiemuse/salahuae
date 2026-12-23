/* Salah — service worker (salah-v3)
   Prayer times must never get stuck stale: the document is NETWORK-FIRST
   (fresh page wins whenever online; the cache is only an offline fallback).
   Same-origin static assets (icons, manifest) are cache-first.
   Cross-origin requests (prayer-time APIs, analytics) go straight to the
   network and are never intercepted. */
'use strict';

var CACHE = 'salah-v3';
var CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-maskable.svg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(CORE);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === CACHE ? null : caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url = new URL(request.url);
  var isDocument = request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html');

  if (isDocument) {
    // Network-first: an updated page always wins on the next visit.
    event.respondWith(
      fetch(request).then(function (response) {
        var copy = response.clone();
        caches.open(CACHE).then(function (cache) {
          cache.put('./index.html', copy);
        });
        return response;
      }).catch(function () {
        return caches.match('./index.html');
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    // Cache-first for same-origin static assets.
    event.respondWith(
      caches.match(request).then(function (hit) {
        return hit || fetch(request).then(function (response) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(request, copy);
          });
          return response;
        });
      })
    );
  }
  // Everything else (APIs, analytics): straight to network, untouched.
});
