// The way out when something looks broken. It runs before everything else and needs none of it,
// so it still works when the rest of the app does not start.
(() => {
  // How things look and work on this page. Chats, groups, levels, rewards, your profile, voices and which service
  // answers are not here, so a reset never touches them.
  const LOOKS = ["theme", "text-size", "doodles", "enter-sends"];
  const PATIENCE = 12_000; // how long starting may take before help is offered

  const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  const isGroup = (value) => isObject(value) && Boolean(value.id) && Boolean(value.name) && Array.isArray(value.members);
  const entries = (value, good) => Object.fromEntries(Object.entries(value).filter(([, entry]) => good(entry)));

  // What each saved list must look like. Each takes what is saved and gives back the part that is fine.
  const SHAPES = {
    chats: (all) =>
      Object.fromEntries(
        Object.entries(entries(all, (chat) => isObject(chat) && Array.isArray(chat.log))).map(([id, chat]) => [
          id,
          { ...chat, log: chat.log.filter((m) => isObject(m) && typeof m.text === "string" && Boolean(m.role)) },
        ]),
      ),
    groups: (all) => all.filter(isGroup),
    calls: (all) => all.filter((call) => isObject(call) && Boolean(call.id)),
    bonds: (all) => entries(all, isObject),
    rewards: (all) => entries(all, isObject),
    status: (all) => ({
      posts: (Array.isArray(all.posts) ? all.posts : []).filter((post) => isObject(post) && typeof post.text === "string"),
      handled: isObject(all.handled) ? all.handled : {},
    }),
  };

  // Puts the looks back to normal and drops saved entries that cannot be read. Whatever is dropped is kept
  // under another name, so nothing is lost for good.
  function clean(store) {
    for (const name of LOOKS) store.removeItem(name);
    for (const [name, sound] of Object.entries(SHAPES)) {
      const before = store.getItem(name);
      if (before === null) continue;
      let after = null;
      try {
        after = JSON.stringify(sound(JSON.parse(before)));
      } catch {
        // None of it can be read.
      }
      if (after === before) continue;
      try {
        store.setItem(`damaged-${name}`, before);
      } catch {
        continue; // No room to keep the old one, so leave it alone.
      }
      if (after === null) store.removeItem(name);
      else store.setItem(name, after);
    }
  }

  // Lets the tests use the part that needs no page.
  if (typeof document === "undefined") {
    globalThis.repair = { clean };
    return;
  }

  // Fetches every file of the page again, past the browser's own copies, then opens the app from the start.
  // Resolves to false when TalkVerse is not running, because a reload would only show the browser's error page.
  async function refresh() {
    const files = performance.getEntriesByType("resource").map((entry) => new URL(entry.name));
    const own = files.filter((url) => url.origin === location.origin && /\.(js|css)$/.test(url.pathname));
    const again = (url) => fetch(url, { cache: "reload", signal: AbortSignal.timeout(5000) });
    try {
      await again(location.pathname);
    } catch {
      return false;
    }
    await Promise.allSettled([...new Set(own.map((url) => url.pathname))].map(again));
    location.reload();
    return true;
  }

  // The cleaning waits for the next start, because this page saves its chats once more as it closes.
  async function reset() {
    sessionStorage.setItem("repair", "asked");
    const reloading = await refresh();
    if (!reloading) sessionStorage.removeItem("repair");
    return reloading;
  }

  let fresh = false;
  try {
    if (sessionStorage.getItem("repair")) {
      sessionStorage.removeItem("repair");
      clean(localStorage);
      fresh = true;
    }
  } catch {
    // Storage is blocked, so there is nothing to clean.
  }

  // ---- When the app does not start ----

  const gone = () => {
    const { online, phone } = document.documentElement.dataset;
    if (online) return "There is no connection. Try again when you have signal.";
    if (phone) return "TalkVerse stopped. Close the app and open it again.";
    return "TalkVerse is not running. Start it with talk, then try again.";
  };

  let started = false;
  let bar = null;
  let slow = false; // the bar only says that opening takes long

  // Its looks are written here because the style sheet may be the part that is missing.
  function help(text = "Something went wrong while opening TalkVerse.") {
    if (bar) return;
    const make = (tag, css, words = "") => {
      const node = document.createElement(tag);
      node.style.cssText = css;
      node.textContent = words;
      return node;
    };
    bar = make("div", "position:fixed;inset:0 0 auto;z-index:99;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:center;padding:14px;background:#1d1f1f;color:#fff;font:16px system-ui,sans-serif");
    bar.setAttribute("role", "alert");
    const say = make("span", "", `${text} Your chats are safe.`);
    bar.append(say);
    for (const [words, act] of [["Refresh", refresh], ["Reset the screen", reset]]) {
      const button = make("button", "padding:8px 16px;border:0;border-radius:20px;background:#fff;color:#111;font:inherit;font-weight:600;cursor:pointer", words);
      button.type = "button";
      button.addEventListener("click", async () => {
        if (!(await act())) say.textContent = gone();
      });
      bar.append(button);
    }
    document.body.append(bar);
  }
  const whenDrawn = (act) => (document.body ? act() : addEventListener("DOMContentLoaded", act, { once: true }));

  addEventListener(
    "error",
    (event) => {
      const file = event.target instanceof HTMLScriptElement || event.target instanceof HTMLLinkElement;
      if (file || (event instanceof ErrorEvent && !started)) whenDrawn(() => help());
    },
    true, // files that fail to load only show up on the way down
  );
  const waiting = setTimeout(() => {
    slow = !bar;
    help("TalkVerse is taking long to open.");
  }, PATIENCE);

  addEventListener("keydown", (event) => {
    if (!event.ctrlKey || !event.altKey || event.code !== "KeyR") return;
    event.preventDefault();
    refresh().then((reloading) => reloading || help(gone()));
  });

  globalThis.repair = {
    refresh,
    reset,
    gone, // why a refresh could not be done
    fresh, // whether this start follows a reset
    started() {
      started = true;
      clearTimeout(waiting);
      if (slow) bar.remove();
    },
  };
})();
