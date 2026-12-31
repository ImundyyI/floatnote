/**
 * @file Runs beside the web version and hands it its own files, so that it opens without a
 * connection. `vite.config.ts` fills in the list of files when it builds the app.
 */
const FILES = ["__FILES__"];
/** Each version has its own store, so that files of two versions never mix. */
const CACHE = "floatnote-__VERSION__";

self.addEventListener("install", (event) => {
  const fresh = FILES.map((file) => new Request(file, { cache: "no-cache" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(fresh)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

// A new version waits until the app asks for it, so that it never changes while someone is writing.
self.addEventListener("message", (event) => {
  if (event.data === "activate") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Everything else is for the sync server.
  if (request.method !== "GET" || url.origin !== location.origin || !FILES.includes(url.pathname)) return;
  event.respondWith(
    caches
      .open(CACHE)
      .then((cache) => cache.match(url.pathname))
      .then((stored) => stored ?? fetch(request)),
  );
});
