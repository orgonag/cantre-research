/**
 * Extra service-worker code (loaded by the generated sw.js through `importScripts`).
 *
 * Releases up to December 2026 kept the map library's files in a run-time cache of their own,
 * `cantre-shell-maplibre`. Now they are stored with the rest of the app (see vite.config.ts), so
 * a phone that updates drops that old cache when the new service worker activates. Nothing here
 * reads a request, a position or any user data.
 */
/* global self, caches */
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('cantre-shell-maplibre'));
});
