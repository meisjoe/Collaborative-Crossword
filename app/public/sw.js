// Keeps the web app's own files so it can open without a connection.
// Network first: online you always get the latest version; offline, the copy
// saved last time. Requests to other sites (the game server) aren't touched.
// The web build (npm run export:web) fills in the version and the list of
// app files, so they're all saved up front, including parts that only load
// when a screen is first opened.
const VERSION = "dev";
const PRECACHE = [/*PRECACHE*/];
const CACHE = `crossword-app-${VERSION}`;
// The app's home page: the site root, or the base path it's served under.
const HOME = new URL(self.registration.scope).pathname;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([HOME, ...PRECACHE])));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  // Every page is the same single-page app.
  const key = req.mode === "navigate" ? HOME : req;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(key).then((hit) => hit || (req.mode === "navigate" ? caches.match(HOME) : Response.error()))),
  );
});
