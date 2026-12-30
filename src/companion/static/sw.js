// Lets the online TalkVerse open where there is no signal, with what this device already has.
// Everything is fetched fresh first; the kept copy is only for when that fails or takes too long.
// The app is many files that ask for each other, so once one of them was late while the app opens, the
// others don't wait for the connection either.
const KEPT = "talkverse-1";
const PATIENCE = 2000;
const OPENING = 15_000;
let opened = 0; // when the page was last asked for
let slow = false;
const LISTS = ["/api/personalities", "/api/routes", "/api/rewards"];
const PICTURES = ["/api/pictures/", "/api/cards/", "/api/library/"]; // their address changes with the picture

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function fresh(request, picture) {
  const response = await fetch(request);
  if (response.ok && response.type === "basic" && !response.redirected) {
    const copy = response.clone();
    const keep = async () => {
      const cache = await caches.open(KEPT);
      // Only the newest of a picture that changed.
      if (picture) await cache.delete(request, { ignoreSearch: true });
      await cache.put(request, copy);
    };
    keep().catch(() => {});
  }
  return response;
}

async function answer(request, picture) {
  const kept = await caches.match(request);
  if (!kept) return fresh(request, picture);
  if (picture) return kept;
  if (request.mode === "navigate") [opened, slow] = [Date.now(), false];
  const opening = Date.now() - opened < OPENING;
  // When the server itself is in trouble, what this device has is better than an error.
  const news = fresh(request)
    .then((response) => (response.status >= 500 ? kept : response))
    .catch(() => ((slow = true), kept));
  if (opening && slow) return kept;
  const late = new Promise((done) => setTimeout(() => done(null), PATIENCE));
  return (await Promise.race([news, late])) ?? ((slow = true), kept);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== location.origin || pathname === "/login") return;
  const picture = PICTURES.some((start) => pathname.startsWith(start));
  if (pathname.startsWith("/api/") && !picture && !LISTS.includes(pathname)) return;
  event.respondWith(answer(request, picture));
});
