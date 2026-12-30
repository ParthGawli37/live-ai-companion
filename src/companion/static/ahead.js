// Gets pictures onto this device before they are opened, so that they show at once. Only for the online
// TalkVerse, where sw.js keeps every picture that was loaded once.
import { fileOf } from "./files.js";

const AT_ONCE = 3; // leaves room for the picture that is opened right now
const asked = new Set();
let queue = [];
let busy = 0;

async function get(one) {
  if (typeof one !== "string") return fileOf(one);
  if (await caches.match(one)) return null;
  return (await fetch(one, { priority: "low" })).blob();
}

function next() {
  while (busy < AT_ONCE && queue.length) {
    const one = queue.shift();
    busy += 1;
    get(one)
      .catch(() => asked.delete(one.id ?? one)) // another time
      .finally(() => {
        busy -= 1;
        next();
      });
  }
}

// `addresses` of saved pictures and `files` of messages. The first ones come first.
export function ahead(addresses, files = []) {
  if (!globalThis.navigator?.serviceWorker?.controller || navigator.connection?.saveData) return;
  const all = [...addresses.filter((address) => address?.startsWith("/api/")), ...files];
  const name = (one) => one.id ?? one;
  const still = new Set(queue.map(name));
  const first = all.filter((one) => !asked.has(name(one)) || still.has(name(one)));
  const names = new Set(first.map(name));
  for (const one of names) asked.add(one);
  queue = [...first, ...queue.filter((one) => !names.has(name(one)))]; // what was asked for last is what you look at now
  const start = globalThis.requestIdleCallback ?? setTimeout;
  start(next);
}
