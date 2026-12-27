// Service worker: caches the app shell so the app opens without a connection,
// and keeps the last response of read-only API calls as an offline fallback.
// Writes (logged sets) are queued by the app itself and retried when back online.
const VERSION = 'open-strength-v7';
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET') return;

  // Photos of imported exercises live in the free-exercise-db fork, pinned to a commit: cache first.
  if (url.origin === 'https://raw.githubusercontent.com' && url.pathname.endsWith('.jpg')) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Exports and backups are always live.
  if (url.pathname.startsWith('/api/export') || url.pathname.startsWith('/api/backups')) return;

  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || Response.error())),
    );
    return;
  }

  // Hashed build assets and exercise photos never change: cache first.
  if (url.pathname.startsWith('/assets/') || (url.pathname.startsWith('/exercises/') && url.pathname.endsWith('.webp'))) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              event.waitUntil(caches.open(VERSION).then((c) => c.put(req, copy)));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Navigations: network first, fall back to the cached shell (SPA routes). Only a good page is kept as the shell; while
  // the server is briefly away (a new release rolling out answers 502/503 for a moment) the kept one opens instead.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            event.waitUntil(caches.open(VERSION).then((c) => c.put('/', copy)));
            return res;
          }
          return res.status >= 500 ? caches.match('/').then((hit) => hit || res) : res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});

// Rest notifications pushed by the server (see web/src/notifications.ts).
self.addEventListener('push', (event) => {
  let data = { title: 'Open Strength', body: '', tag: 'open-strength' };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    // A push without JSON still shows the default notification.
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      vibrate: [200, 100, 200],
    }),
  );
});

// Tapping the notification brings the app (and the running workout) back.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => 'focus' in w);
      return open ? open.focus() : self.clients.openWindow('/');
    }),
  );
});
