/* Salah — service worker (salah-v43)
   Prayer times must never get stuck stale: the document is NETWORK-FIRST
   (fresh page wins whenever online; the cache is only an offline fallback).
   Same-origin static assets (icons, manifest) are cache-first.
   Cross-origin requests (prayer-time APIs, analytics) go straight to the
   network and are never intercepted.
   v4 adds Web Push: prayer-start reminders sent by the salah-push Worker.
   v5: version bump only (reminders-row blocked-state hardening in the page);
   the push and notificationclick handlers are unchanged. */
'use strict';

var CACHE = 'salah-v43';
var CORE = [
  './',
  './index.html',
  './oman-mera.js',
  './privacy.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon-maskable.svg',
  './pwa-icons-png/icon-192.png',
  './pwa-icons-png/icon-512.png',
  './pwa-icons-png/icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  /* No skipWaiting here: a freshly installed worker WAITS until the page's
     "Update" prompt (or the Settings "Update app" button) posts
     SKIP_WAITING — that single tap is what activates the new version, so
     nobody ever has to uninstall/reinstall the app to get an update. */
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(CORE);
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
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

/* Prayer-start reminders (Web Push). Payload: {title, body, tag, url}. */
self.addEventListener('push', function (event) {
  var data = { title: 'Salah Reminder', body: 'Prayer time', tag: 'salah-reminder', url: './' };
  if (event.data) {
    try {
      var j = event.data.json();
      if (j.title) data.title = j.title;
      if (j.body) data.body = j.body;
      if (j.tag) data.tag = j.tag;
      if (j.url) data.url = j.url;
    } catch (e) {
      var t = event.data.text();
      if (t) data.body = t;
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: './pwa-icons-png/icon-192.png',
      badge: './pwa-icons-png/icon-192.png',
      tag: data.tag,
      data: { url: data.url }
    })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if ((list[i].url.indexOf('/salahuae/') > -1 || list[i].url.indexOf('salahqo.com') > -1) && 'focus' in list[i]) return list[i].focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});
