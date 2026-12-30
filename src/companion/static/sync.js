// Keeps the chats and settings of this browser the same as those of your other devices.
//
// The app saves everything in the browser as it always has. With the online TalkVerse, this file
// sends what changed to the server and brings in what another device changed. Each chat, relationship
// and set of rewards travels on its own, as "chats/<id>", so a message never resends everything.
// `synced` remembers, for each of them, the server's number and a fingerprint of the value both had.
const SPLIT = ["chats", "bonds", "rewards"];
const LISTS = ["groups", "calls", "status"];
const PLAIN = ["route", "theme", "text-size", "doodles", "enter-sends", "texts-first", "statuses", "status-pictures", "my-name", "my-picture"];
const MOST = 2_500_000; // bytes in one request; the server takes 4.5 MB
const WAIT = 1500; // after a change, so that a burst goes in one request
const LOOK = 30_000; // how often to look for news while the page is in use

export function fingerprint(text) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const parse = (text) => {
  try {
    return JSON.parse(text) ?? undefined;
  } catch {
    return undefined;
  }
};

// ---- What is saved, in parts ----

export function parts(store) {
  const found = new Map();
  for (const name of SPLIT) {
    const all = parse(store.getItem(name));
    if (!all || typeof all !== "object") continue;
    for (const [id, value] of Object.entries(all)) found.set(`${name}/${id}`, JSON.stringify(value));
  }
  for (const name of [...LISTS, ...PLAIN]) {
    const value = store.getItem(name);
    if (value !== null) found.set(name, value);
  }
  return found;
}

// What this browser changed since both had the same.
export function changes(store, synced) {
  const now = parts(store);
  const changed = [];
  for (const [name, value] of now) {
    const [base, mark] = synced.items[name] ?? [0, ""];
    if (fingerprint(value) !== mark) changed.push({ name, value, base });
  }
  for (const [name, [base, mark]] of Object.entries(synced.items)) {
    if (!mark || now.has(name) || LISTS.includes(name)) continue;
    // A list that is missing as a whole was lost or damaged, which is not the same as emptied.
    const [list, id] = name.split("/");
    if (id !== undefined && !parse(store.getItem(list))) continue;
    changed.push({ name, value: null, base });
  }
  return changed;
}

// Puts values in the browser. Throws when there is no room.
export function put(store, values) {
  for (const list of SPLIT) {
    const mine = [...values].filter(([name]) => name.startsWith(`${list}/`));
    if (!mine.length) continue;
    const all = parse(store.getItem(list)) ?? {};
    for (const [name, value] of mine) {
      const id = name.slice(list.length + 1);
      if (value === null) delete all[id];
      else all[id] = JSON.parse(value);
    }
    store.setItem(list, JSON.stringify(all));
  }
  for (const [name, value] of values) {
    if (name.includes("/")) continue;
    if (value === null) store.removeItem(name);
    else store.setItem(name, value);
  }
}

// ---- Two devices changed the same thing ----

function union(theirs = [], mine = [], key, pick = (_, b) => b) {
  const all = new Map(theirs.map((item) => [key(item), item]));
  for (const item of mine) all.set(key(item), all.has(key(item)) ? pick(all.get(key(item)), item) : item);
  return [...all.values()];
}
const byAt = (a, b) => (a.at ?? 0) - (b.at ?? 0);
const at = (item) => item.at;

const COMBINE = {
  chats: (theirs, mine) => ({
    ...theirs,
    ...mine,
    log: union(theirs.log, mine.log, (m) => `${m.role} ${m.at} ${m.by ?? ""}`, (a, b) => (a.deleted ? a : b)).sort(byAt),
  }),
  bonds: (theirs, mine) => {
    const [older, newer] = (theirs.seen ?? 0) > (mine.seen ?? 0) ? [mine, theirs] : [theirs, mine];
    return { ...older, ...newer, best: Math.max(older.best ?? 0, newer.best ?? 0, older.level ?? 0, newer.level ?? 0) };
  },
  rewards: (theirs, mine) => ({
    ...theirs,
    ...mine,
    opened: Math.max(theirs.opened ?? 0, mine.opened ?? 0),
    cards: union(theirs.cards, mine.cards, (card) => card.level).sort((a, b) => a.level - b.level),
    stories: union(theirs.stories, mine.stories, at, (a, b) => ((a.scenes?.length ?? 0) > (b.scenes?.length ?? 0) ? a : b)).sort(byAt),
    powers: union(theirs.powers, mine.powers, at).sort(byAt),
    things: union(theirs.things, mine.things, at).sort(byAt),
  }),
  groups: (theirs, mine) => union(theirs, mine, (group) => group.id),
  calls: (theirs, mine) => union(theirs, mine, (call) => `${call.id} ${call.at}`).sort((a, b) => b.at - a.at).slice(0, 50),
  status: (theirs, mine) => ({
    posts: union(theirs.posts, mine.posts, (post) => `${post.by} ${post.at}`, (a, b) => ({ ...b, seen: a.seen || b.seen })).sort(byAt),
    handled: { ...theirs.handled, ...mine.handled },
  }),
};

// Both are text, or null when it was deleted. Something that still exists wins from a deletion.
export function combine(name, theirs, mine) {
  if (theirs === null || theirs === undefined) return mine ?? null;
  if (mine === null || mine === undefined) return theirs;
  const act = COMBINE[name.split("/")[0]];
  const [a, b] = [parse(theirs), parse(mine)];
  return act && a && b ? JSON.stringify(act(a, b)) : mine;
}

// The same for everything a computer sends to the online copy, which may be in use already. Nothing
// says which of the two is newer, so all messages of both are kept, and for the rest the online one counts.
export function join(name, online, here) {
  if (name.startsWith("bonds/") && online && here) {
    const [a, b] = [parse(online), parse(here)];
    if (a && b) {
      const longest = (b.talks ?? 0) > (a.talks ?? 0) ? b : a; // the one they know you best from
      const notes = union(a.notes, b.notes, (note) => note.text).sort(byAt);
      return JSON.stringify({ ...longest, notes, best: Math.max(a.best ?? 0, b.best ?? 0, longest.level ?? 0) });
    }
  }
  return combine(name, here, online);
}

// A copy of what is saved, so that sending it can never change it.
export function copyOf(store) {
  const all = new Map();
  for (const name of [...SPLIT, ...LISTS, ...PLAIN]) {
    const value = store.getItem(name);
    if (value !== null) all.set(name, value);
  }
  return {
    getItem: (name) => all.get(name) ?? null,
    setItem: (name, value) => all.set(name, value),
    removeItem: (name) => all.delete(name),
  };
}

// ---- Trading ----

// As many as fit in one request, and always at least one.
export function batch(changed) {
  let size = 0;
  const fits = [];
  for (const item of changed) {
    size += new Blob([item.value ?? ""]).size + 200;
    if (fits.length && size > MOST) break;
    fits.push(item);
  }
  return fits;
}

// Trades until both sides have everything. `send` posts one request and returns the answer.
// `ready` is asked before anything here is replaced, and `taken` is told right after, before anything
// else can happen. Returns "same", "changed" or "later".
// `moved` is told when the other side is a new one.
// `both` makes one value of two, when each side has its own.
export async function trade(store, synced, send, ready = () => true, both = combine, taken = () => {}, moved = () => {}) {
  let result = "same";
  for (;;) {
    const changed = changes(store, synced);
    const sent = batch(changed);
    const answer = await send({ since: synced.rev, items: sent, id: synced.id ?? "" });
    if (answer.other) {
      // The online TalkVerse has another database now. Everything here goes there, and is combined.
      Object.assign(synced, { id: answer.other, rev: 0, items: {} });
      moved();
      continue;
    }
    for (const { name, value } of sent) {
      if (name in answer.written) synced.items[name] = [answer.written[name], value === null ? "" : fingerprint(value)];
    }
    const news = answer.items.filter(({ name, rev }) => rev !== synced.items[name]?.[0]);
    if (news.length) {
      const wanted = () => {
        const now = parts(store); // it may have changed while the request was out
        const values = new Map();
        for (const { name, value } of news) {
          const mine = now.get(name) ?? null;
          const touched = (mine === null ? "" : fingerprint(mine)) !== (synced.items[name]?.[1] ?? "");
          const next = touched ? both(name, value, mine) : value;
          // It is often our own, sent before with an answer that never arrived.
          if (next !== mine) values.set(name, next);
        }
        return values;
      };
      if (wanted().size) {
        // Not now. The number stays where it was, so the same news comes again next time.
        if (!ready()) return "later";
        const values = wanted();
        put(store, values);
        result = "changed";
        taken(values);
      }
      for (const { name, value, rev } of news) synced.items[name] = [rev, value === null ? "" : fingerprint(value)];
    }
    synced.rev = Math.max(synced.rev, answer.rev);
    if (!answer.more && !changes(store, synced).length) return result;
  }
}

// ---- With GitHub. See github.js ----

// Where the last sync ended, or the beginning when the repository is another one or went back in time.
export function markFor(there, mark) {
  const same = mark?.items && mark.id === there.id && mark.rev <= there.rev;
  return same ? { rev: mark.rev, items: mark.items, known: true } : { rev: 0, items: {}, known: false };
}

const DAY = 24 * 3_600_000;
export const isDue = (mark, now) => Boolean(mark?.at) && (now - mark.at >= DAY || mark.at > now);

// ---- In the page ----

const setItem = globalThis.Storage?.prototype.setItem;
const removeItem = globalThis.Storage?.prototype.removeItem;
const store = {
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => setItem.call(localStorage, name, value),
  removeItem: (name) => removeItem.call(localStorage, name),
};
const kept = new Set([...SPLIT, ...LISTS, ...PLAIN]);

let synced = { rev: 0, items: {} };
let movedTo = false; // the online TalkVerse got a new database, which has no files yet
let frozen = false; // signed out, so nothing is saved or sent any more
let timer = null;
let running = null;
let used = Date.now();

const remember = () => store.setItem("synced", JSON.stringify(synced));

async function send(body, wait = 20_000) {
  const response = await fetch("/api/saved", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(wait),
  });
  if (response.status === 401) {
    location.replace("/login");
    return new Promise(() => {}); // nothing more happens on this page
  }
  if (!response.ok) throw new Error(`Not saved online (${response.status})`);
  return response.json();
}

function soon(wait = WAIT) {
  clearTimeout(timer);
  timer = setTimeout(sync, wait);
}

const ready = () => document.dispatchEvent(new Event("before-news", { cancelable: true }));

// The app takes it in while it is open. See news.js.
function taken(values) {
  const names = [...values.keys()];
  const detail = new Set([...names, ...names.map((name) => name.split("/")[0])]);
  document.dispatchEvent(new CustomEvent("news", { detail }));
  document.dispatchEvent(new CustomEvent("news-taken", { detail }));
}

// Trades what this browser has with another place than the online TalkVerse. See github.js.
export const tradeHere = (mark, send, both) => trade(store, mark, send, ready, both, taken);

function sync() {
  if (frozen) return running;
  clearTimeout(timer);
  running ??= trade(store, synced, send, ready, combine, taken, () => (movedTo = true))
    .then((result) => {
      remember();
      if (movedTo) document.dispatchEvent(new Event("moved"));
      movedTo = false;
      if (result === "later") soon(5000);
    })
    .catch(remember) // No connection. The next look sends it.
    .finally(() => (running = null));
  return running;
}

// Whether a name in a backup is something this app keeps.
export const isKept = (name) => {
  const [list, id] = [name.split("/")[0], name.slice(name.indexOf("/") + 1)];
  return SPLIT.includes(list) ? name.includes("/") && id.length > 0 && id.length <= 200 : [...LISTS, ...PLAIN].includes(name);
};

// Puts values from a backup in place, as if another device had sent them. `make` says which, once the
// app has saved what it was busy with. When there is no room, everything stays as it was.
export async function takeHere(make) {
  if (!ready()) throw new Error("Someone is still writing. Wait until they are done, then try again.");
  const values = make();
  const before = copyOf(localStorage);
  try {
    put(localStorage, values); // seen by keepInSync, so an online copy gets it too
  } catch (error) {
    for (const name of kept) {
      const value = before.getItem(name);
      if (value === null) localStorage.removeItem(name);
      else localStorage.setItem(name, value);
    }
    throw error;
  }
  taken(values);
}

// Runs when the app is there to take in news.
export function keepInSync() {
  Storage.prototype.setItem = function (name, value) {
    if (this !== localStorage || !kept.has(name)) return setItem.call(this, name, value);
    if (frozen) return;
    setItem.call(this, name, value);
    soon();
  };
  Storage.prototype.removeItem = function (name) {
    if (this !== localStorage || !kept.has(name)) return removeItem.call(this, name);
    if (frozen) return;
    removeItem.call(this, name);
    soon();
  };
  for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, () => (used = Date.now()), { passive: true });
  // Leaving the app on a phone may stop it, so what is left goes out right then.
  document.addEventListener("visibilitychange", () => {
    used = Date.now();
    setTimeout(sync); // after the app has saved the text you were writing
  });
  addEventListener("online", sync);
  setInterval(() => {
    if (!document.hidden && Date.now() - used < 5 * 60_000) sync();
  }, LOOK);
  sync();
}

// Runs before the app. Resolves to whether this is the online TalkVerse. A device that was here before
// opens with what it has, and what is new comes in after that. One that has nothing yet has to wait, and
// this fails when it cannot get it.
export async function openSync() {
  // The app that needs no other computer. Nothing is kept anywhere else.
  if (globalThis.TalkVerseApp?.alone?.()) {
    document.cookie = `zone=${-new Date().getTimezoneOffset()}; path=/; max-age=31536000; samesite=lax`;
    return false;
  }
  const before = parse(store.getItem("synced"));
  if (before?.items) synced = before;
  document.cookie = `zone=${-new Date().getTimezoneOffset()}; path=/; max-age=31536000; samesite=lax`;
  if (before) return true;
  let local = false;
  try {
    await trade(store, synced, async (body) => {
      const answer = await send(body, 30_000);
      if ((local = Boolean(answer.local))) throw new Error("Not the online TalkVerse");
      return answer;
    });
    remember();
  } catch (error) {
    if (local) return false;
    throw error;
  }
  return true;
}

// Takes everything of yours off this device.
export async function signOut() {
  await sync();
  if (changes(store, synced).length) throw new Error("not sent");
  await fetch("/api/logout", { method: "POST" });
  frozen = true;
  localStorage.clear();
  sessionStorage.clear();
  for (const name of ["voice", "files", "saving"]) {
    await new Promise((done) => {
      const gone = indexedDB.deleteDatabase(name);
      gone.onsuccess = gone.onerror = gone.onblocked = done;
    });
  }
  for (const name of (await globalThis.caches?.keys()) ?? []) await caches.delete(name);
  location.replace("/login");
}
