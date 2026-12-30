// Settings > GitHub: a private copy of everything in both directions, and a public list of contacts.
// The server on this computer does the work with Git. See github.py.
import { savedFiles, takeFile } from "./files.js";
import { el } from "./format.js";
import { go, toast } from "./panels.js";
import { notify } from "./settings.js";
import { combine, isDue, join, markFor, tradeHere } from "./sync.js";
import { savedSounds, takeSound } from "./voice.js";

const $ = (id) => document.getElementById(id);
const MARK = "github-synced"; // what both had after the last sync, and when that was
const HIDDEN = "github-not-public"; // contacts without a tick, and everyone who had one or not
const LOOK = 10 * 60_000; // how often to see whether a day has passed, or to try again
const TRIES = 3;
const ALONE = Boolean(document.documentElement.dataset.phone); // the app that runs all of it on the phone

const read = (name) => {
  try {
    return JSON.parse(localStorage.getItem(name)) ?? null;
  } catch {
    return null;
  }
};

async function ask(method, path, body, type = "application/json") {
  let response;
  try {
    response = await fetch(`/api/github${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": type },
      body: body instanceof Blob || body === undefined ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error(ALONE ? "TalkVerse is not running. Close it fully and open it again." : "TalkVerse is not running. Start it with talk, then try again.");
  }
  if (response.status === 204) return null;
  if (response.ok && !response.headers.get("content-type")?.includes("json")) return response.blob();
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const error = new Error(typeof data.detail === "string" ? data.detail : "That did not work. Try again.");
  error.again = response.status === 412;
  throw error;
}

async function once(address, quiet, say) {
  say("Getting the newest copy from GitHub...");
  const there = await ask("PUT", "/start", { address, quiet });
  const run = `?run=${there.run}`;
  const mark = markFor(there, read(MARK));
  const result = await tradeHere(mark, (body) => ask("PUT", `/saved${run}`, body), mark.known ? combine : join);
  if (result === "later") throw Object.assign(new Error("Someone is writing or a window is open. Sync again when that is done."), { later: true });

  const have = await ask("GET", `/have${run}`);
  const [sounds, files] = [await savedSounds(), await savedFiles()];
  const saved = localStorage.getItem("chats") ?? "";
  const send = async (kind, list) => {
    for (const [id, blob] of list) {
      if (!blob?.size || have[kind].includes(id) || !saved.includes(id)) continue;
      await ask("PUT", `/${kind}/${id}${run}`, blob, blob.type || "application/octet-stream").catch((error) => {
        if (error.message.includes("not running")) throw error; // one that cannot be kept does not stop the rest
      });
    }
  };
  say("Putting your pictures and voice messages together...");
  await send("sounds", sounds);
  await send("shared", files);
  say("Sending to GitHub. The first time can take a few minutes. You can go on chatting.");
  const done = await ask("PUT", `/finish${run}`);
  // Only now do both have the same.
  localStorage.setItem(MARK, JSON.stringify({ id: there.id, rev: mark.rev, items: mark.items, at: Date.now() }));

  const types = new Map();
  for (const chat of Object.values(read("chats") ?? {})) for (const { file } of chat.log ?? []) if (file?.id) types.set(file.id, file.type);
  const takeTyped = (id, blob) => takeFile(id, new Blob([blob], { type: types.get(id) ?? "" }));
  for (const [kind, mine, take] of [["sounds", sounds, takeSound], ["shared", files, takeTyped]]) {
    const known = new Set(mine.map(([id]) => id));
    for (const id of done[kind]) if (!known.has(id)) await take(id, await ask("GET", `/${kind}/${id}`));
  }
  return { ...done, changed: result === "changed" };
}

let running = false;
let failed = false; // the last daily one did, which is told once
let wait = 0; // when the next daily one may be tried

// On the page when you are looking at it, and otherwise as a notification.
function tell(text) {
  toast(text);
  notify("TalkVerse", text, "/icon-192.png", () => go("github"));
}

async function sync(address, { quiet = false } = {}) {
  if (running) return;
  running = true;
  $("github-sync").disabled = true;
  const say = (text) => ($("github-hint").textContent = text);
  try {
    let done;
    for (let left = TRIES; !done; ) {
      try {
        done = await once(address, quiet, say);
      } catch (error) {
        if (!error.again || !(left -= 1)) throw error;
      }
    }
    say(lastTime());
    if (done.arrived || done.changed) $("github-show").hidden = false;
    $("github-first").hidden = true;
    failed = false;
    tell(done.arrived || done.changed ? "Synced with GitHub. Something new came in." : "Synced with GitHub");
  } catch (error) {
    if (!quiet) {
      say(error.message);
      notify("TalkVerse", `GitHub sync: ${error.message}`, "/icon-192.png", () => go("github"));
    } else if (error.later) say(lastTime());
    else {
      const text = `The daily GitHub sync did not work. ${error.message}`;
      say(text);
      if (!failed) tell(text);
      failed = true;
      wait = Date.now() + 3_600_000;
    }
  } finally {
    running = false;
    $("github-sync").disabled = false;
  }
}

function lastTime() {
  const at = read(MARK)?.at;
  return at ? `Last synced ${new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.` : "";
}

const newRepository = (address, visibility, about) => {
  const [owner, name] = address.replace(/^(https:\/\/)?(www\.)?github\.com\//, "").split("/");
  return `https://github.com/new?${new URLSearchParams({ owner, name: name ?? "", visibility, description: about })}`;
};

async function open() {
  const saved = await ask("GET", "").catch(() => null);
  if (!saved) return;
  $("github-address").value ||= saved.private;
  $("public-address").value ||= saved.public;
  $("github-first").hidden = saved.used;
  $("github-create").href = newRepository(saved.private, "private", "My TalkVerse, private copy");
  $("public-create").href = newRepository(saved.public, "public", "My TalkVerse contacts");
  if (!running && !$("github-hint").textContent) $("github-hint").textContent = lastTime();
}

// ---- The sign-in of the phone, which has no Git of its own ----

function drawToken({ saved }) {
  $("token-state").textContent = saved ? "This phone has a GitHub token, kept encrypted. Put in a new one when GitHub refuses it." : "GitHub needs to know that this phone is yours. You do this once.";
  $("token-how").open = !saved;
  $("token-remove").hidden = !saved;
}

if (ALONE) {
  const about = { name: "TalkVerse phone", description: "Syncs TalkVerse with my own repository", contents: "write", expires_in: "365" };
  $("token-create").href = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams(about)}`;
  $("github").addEventListener("shown", () => ask("GET", "/token").then(drawToken).catch(() => {}));
  $("token-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const say = (text) => ($("token-hint").textContent = text);
    $("token-save").disabled = true;
    say("Checking it with GitHub...");
    try {
      drawToken(await ask("PUT", "/token", { token: $("token").value }));
      $("token").value = "";
      say("The token works. Now press Sync with GitHub.");
    } catch (error) {
      say(error.message);
    } finally {
      $("token-save").disabled = false;
    }
  });
  $("token-remove").addEventListener("click", async () => {
    await ask("DELETE", "/token").then(() => drawToken({ saved: false })).catch((error) => toast(error.message));
    $("token-hint").textContent = "";
  });
}

// ---- Once a day ----

async function daily() {
  if (running || Date.now() < wait || !isDue(read(MARK), Date.now())) return;
  const saved = await ask("GET", "").catch(() => null);
  if (saved?.used) await sync(saved.private, { quiet: true });
}

// ---- The public list ----

async function choose() {
  const { personalities } = await (await fetch("/api/personalities")).json();
  const [bonds, before] = [read("bonds") ?? {}, read(HIDDEN)];
  $("public-list").replaceChildren(
    ...personalities.map((person) => {
      const level = bonds[person.id]?.level ?? 0;
      const box = el("input");
      box.type = "checkbox";
      box.value = person.id;
      box.dataset.level = level;
      box.checked = before?.seen.includes(person.id) ? !before.hidden.includes(person.id) : !person.own || Boolean(person.character_from);
      const who = [person.inspired_by, person.character_from].filter(Boolean).join(", from ");
      const words = el("span", "", `${person.name}, level ${level}`);
      words.append(el("small", "", [person.summary, who && `Inspired by ${who}`].filter(Boolean).join(" · ")));
      const label = el("label");
      label.append(box, words);
      const item = el("li");
      item.append(label);
      return item;
    }),
  );
  $("public-form").hidden = false;
}

if (!document.documentElement.dataset.online) {
  $("github").addEventListener("shown", open);
  $("github-form").addEventListener("submit", (event) => {
    event.preventDefault();
    sync($("github-address").value);
  });
  $("github-show").addEventListener("click", () => repair.refresh());
  $("public-choose").addEventListener("click", () => choose().catch(() => toast("The contacts could not be loaded. Try again.")));
  $("public-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const boxes = [...$("public-list").querySelectorAll("input")];
    const people = boxes.filter((box) => box.checked).map((box) => ({ id: box.value, level: Number(box.dataset.level) }));
    const say = (...what) => $("public-hint").replaceChildren(...what);
    if (!people.length) return say("Tick at least one contact.");
    $("public-send").disabled = true;
    try {
      say("Sending to GitHub...");
      const done = await ask("PUT", "/public", { address: $("public-address").value, people });
      localStorage.setItem(HIDDEN, JSON.stringify({ seen: boxes.map((box) => box.value), hidden: boxes.filter((box) => !box.checked).map((box) => box.value) }));
      const link = el("a", "", done.web);
      Object.assign(link, { href: done.web, target: "_blank", rel: "noopener" });
      say(`${done.people} ${done.people === 1 ? "contact is" : "contacts are"} on `, link, done.public ? "." : ". The repository is still private, so only you can see it.");
      $("public-form").hidden = true;
    } catch (error) {
      say(error.message);
    } finally {
      $("public-send").disabled = false;
    }
  });
  setTimeout(daily, 60_000); // after the app has settled
  setInterval(daily, LOOK);
}
