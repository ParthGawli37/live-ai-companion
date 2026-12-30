// The settings that live in this browser: how the app looks, who you are, and notifications.
import { el } from "./format.js";
import { sure, toast } from "./panels.js";
import { shrink } from "./people.js";

const $ = (id) => document.getElementById(id);

const read = (name) => localStorage.getItem(name) ?? "";

// ---- Switches and lists ----

// Each switch is saved as "yes" or "no". Reading `on(name)` gives what is chosen now.
const SWITCHES = { doodles: true, "enter-sends": true, "texts-first": true, statuses: true, "status-pictures": true, notify: Boolean(globalThis.TalkVerseApp?.alone?.()) };
export const on = (name) => (read(name) || (SWITCHES[name] ? "yes" : "no")) === "yes";

function look() {
  document.documentElement.style.colorScheme = read("theme") || "light dark";
  document.documentElement.dataset.size = read("text-size");
  document.body.classList.toggle("doodles", on("doodles"));
}

for (const name of Object.keys(SWITCHES)) {
  $(name).checked = on(name);
  $(name).addEventListener("change", () => {
    localStorage.setItem(name, $(name).checked ? "yes" : "no");
    look();
  });
}
for (const name of ["theme", "text-size"]) {
  $(name).value = read(name);
  $(name).addEventListener("change", () => {
    localStorage.setItem(name, $(name).value);
    look();
  });
}
look();

// ---- Notifications ----

function allowed() {
  if (!on("notify")) return;
  if (globalThis.Notification?.permission === "granted") return;
  $("notify").checked = false;
  localStorage.setItem("notify", "no");
}
// The app on the phone asks once, like any messenger. After that the switch says what was chosen.
if (globalThis.TalkVerseApp?.alone?.() && !read("notify")) {
  globalThis.Notification?.requestPermission().then((answer) => {
    localStorage.setItem("notify", answer === "granted" ? "yes" : "no");
    $("notify").checked = on("notify");
  });
} else allowed();

$("notify").addEventListener("change", async () => {
  $("notify-hint").textContent = "";
  if (!on("notify")) return;
  await globalThis.Notification?.requestPermission();
  allowed();
  if (!on("notify")) $("notify-hint").textContent = globalThis.TalkVerseApp ? "Android blocks notifications for TalkVerse. Allow them in the phone's Settings, under Apps." : "Your browser blocks notifications for this page. Allow them there first.";
});

// Tells you about a message, or a sync, while you are looking at something else. That can also be another
// window next to this one.
export function notify(title, text, picture, open) {
  if ((!document.hidden && document.hasFocus()) || !on("notify")) return;
  let note;
  try {
    note = new Notification(title, { body: text, icon: picture, tag: title, renotify: true });
  } catch {
    return; // Chrome on a phone has no such notifications
  }
  note.addEventListener("click", () => {
    window.focus();
    note.close();
    open();
  });
}

// ---- You ----

const readMe = () => ({ name: read("my-name"), picture: read("my-picture") });
export const me = readMe();
let picture = me.picture;

function drawMe() {
  const name = me.name || "You";
  $("my-name").textContent = name;
  for (const node of document.querySelectorAll(".avatar.me")) {
    // The big one on the profile page shows a picture before it is saved.
    const shown = node.closest("#profile") ? picture : me.picture;
    node.textContent = shown ? "" : name[0];
    if (shown) node.append(Object.assign(el("img"), { src: shown, alt: "" }));
  }
  $("my-no-picture").hidden = !picture;
}

$("profile").addEventListener("shown", () => {
  picture = me.picture;
  $("my-name-input").value = me.name;
  drawMe();
});
$("my-picture").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    picture = await shrink(file);
  } catch {
    toast("That picture could not be opened. Try a JPG or PNG.");
  }
  event.target.value = "";
  drawMe();
});
$("my-no-picture").addEventListener("click", () => {
  picture = "";
  drawMe();
});
$("profile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  Object.assign(me, { name: $("my-name-input").value.trim(), picture });
  try {
    localStorage.setItem("my-name", me.name);
    localStorage.setItem("my-picture", me.picture);
    toast("Profile saved");
  } catch {
    toast("The browser's storage is full, so this lasts until you close the page.");
  }
  drawMe();
});
drawMe();

// Another device chose something else.
document.addEventListener("news", () => {
  for (const name of Object.keys(SWITCHES)) $(name).checked = on(name);
  for (const name of ["theme", "text-size"]) $(name).value = read(name);
  look();
  Object.assign(me, readMe());
  picture = me.picture;
  drawMe();
});

// ---- Fixing problems ----

async function fix(act, doing) {
  $("repair-hint").textContent = doing;
  if (!(await act())) $("repair-hint").textContent = repair.gone();
}
$("refresh").addEventListener("click", () => fix(repair.refresh, "Refreshing..."));
$("reset").addEventListener("click", async () => {
  const text = "Theme, text size, wallpaper and the Enter key go back to how they came. Your chats, groups, levels, rewards, voices and profile stay.";
  if (await sure("Reset the screen?", text, "Reset")) fix(repair.reset, "Resetting...");
});
$("repair").addEventListener("shown", () => ($("repair-hint").textContent = ""));
if (repair.fresh) toast("The screen was reset. Your chats are all here.");

// ---- Shortcuts ----

export const SHORTCUTS = [
  ["N", "New chat"],
  ["G", "New group"],
  ["K", "Search chats"],
  ["F", "Search in this chat"],
  ["S", "Settings"],
];
$("keys").append(
  ...[...SHORTCUTS.map(([key, what]) => [["Ctrl", "Alt", key], what]), [["Ctrl", "Alt", "R"], "Refresh when something looks broken"], [["Esc"], "Go back or close the chat"]].map(
    ([keys, what]) => {
      const row = el("div");
      const buttons = el("dd");
      buttons.append(...keys.map((key) => el("kbd", "", key)));
      row.append(el("dt", "", what), buttons);
      return row;
    },
  ),
);
