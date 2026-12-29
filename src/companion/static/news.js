// When another device changed something, sync.js puts it in the browser's storage while the app is open.
// It then sends "news" with the names that changed, and each part of the app takes in its own. After
// that "news-taken" says that everything is in place, so what is on screen can be drawn again.

// `target` is the object or list a part of the app works with. `load` reads it from the storage.
export function takeNews(name, target, load) {
  globalThis.document?.addEventListener("news", ({ detail }) => detail.has(name) && refill(target, load()));
}

// The same object with other contents, because others hold on to it.
export function refill(target, fresh) {
  if (Array.isArray(target)) return void target.splice(0, target.length, ...fresh);
  for (const key of Object.keys(target)) if (!(key in fresh)) delete target[key];
  Object.assign(target, fresh);
}
