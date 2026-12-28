// Lets the online TalkVerse open where there is no signal, with what this device already has.
// Everything is fetched fresh first; the kept copy is only for when that fails or takes too long.
const KEPT = "talkverse-1";
const PATIENCE = 4000;
const LISTS = ["/api/personalities", "/api/routes", "/api/rewards"];
const PICTURES = ["/api/pictures/", "/api/cards/", "/api/library/"]; // their address changes with the picture

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function fresh(request) {
  const response = await fetch(request);
  if (response.ok && response.type === "basic" && !response.redirected) {
    const copy = response.clone();
    caches.open(KEPT).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

async function answer(request, picture) {
  const kept = await caches.match(request);
  if (!kept) return fresh(request);
  if (picture) return kept;
  const late = new Promise((done) => setTimeout(done, PATIENCE, kept));
  return Promise.race([fresh(request).catch(() => kept), late]);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== location.origin || pathname === "/login") return;
  const picture = PICTURES.some((start) => pathname.startsWith(start));
  if (pathname.startsWith("/api/") && !picture && !LISTS.includes(pathname)) return;
  event.respondWith(answer(request, picture));
});
