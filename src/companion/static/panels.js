// Moving around: the panels on the left, menus, questions and short notices.
import { el, icon } from "./format.js";

const $ = (id) => document.getElementById(id);
const ROOTS = ["chats", "status-panel", "rewards-panel", "calls", "settings"]; // the ones with a button in the bar on the far left
const WIDE = matchMedia("(min-width: 44.01rem)"); // room for the list of settings and a page next to each other
const FIRST_PAGE = "profile"; // shown next to the list of settings until another page is picked
let path = [];
let before = null; // where you were when you opened settings

export const place = () => path.at(-1);

// Settings fill the whole window: the list on the left with the chosen page next to it, or one of them at a time
// when the window is narrow. The chat stays as it is behind them.
export const inSettings = () => path[0] === "settings";

function show(focus) {
  const settings = inSettings();
  const left = !settings && document.body.classList.contains("in-settings");
  const page = place() === "settings" ? FIRST_PAGE : place();
  for (const panel of document.querySelectorAll(".panel")) {
    panel.hidden = panel.id !== page && !(settings && panel.id === "settings");
  }
  for (const item of document.querySelectorAll("#settings [data-go]")) {
    item.toggleAttribute("aria-current", item.dataset.go === (path[1] ?? FIRST_PAGE));
  }
  document.body.classList.toggle("in-settings", settings);
  document.body.classList.toggle("on-page", settings && path.length > 1);
  for (const button of document.querySelectorAll("#rail [data-go]")) {
    const here = button.dataset.go === (path.includes("profile") ? "profile" : path[0]);
    button.toggleAttribute("aria-current", here);
  }
  document.body.classList.remove("in-chat");
  const panel = $(place());
  if (focus) (panel.querySelector("[data-back]") ?? panel.querySelector("input, button"))?.focus();
  $(page).dispatchEvent(new Event("shown"));
  if (page !== place()) panel.dispatchEvent(new Event("shown"));
  if (left) document.dispatchEvent(new Event("left-settings"));
}

// Shows a panel. A panel that is already on the way here is returned to instead of added again.
export function go(id, { focus = true } = {}) {
  if (id === "settings" && !inSettings()) before = { path, chat: document.body.classList.contains("in-chat") };
  if (ROOTS.includes(id)) path = [];
  else if (!path.length) path = ["chats"];
  if (path.includes(id)) path.length = path.indexOf(id);
  path.push(id);
  show(focus);
}

// Returns false when there is nothing to go back to.
export function back() {
  if (inSettings() && path.length <= (WIDE.matches ? 2 : 1)) {
    path = before.path.length ? before.path : ["chats"];
    show(!before.chat);
    document.body.classList.toggle("in-chat", before.chat);
    return true;
  }
  if (path.length < 2) return false;
  path.pop();
  show(true);
  return true;
}

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-back]")) back();
  const to = event.target.closest("[data-go]")?.dataset.go;
  // These settings pages also have a button elsewhere: the profile picture in the bar, and a notice above the chats.
  // Picking from the list of settings replaces the page that was open next to it.
  if (["profile", "repair"].includes(to) || (to && event.target.closest("#settings"))) go("settings", { focus: false });
  if (to) go(to);
});

// ---- Menus ----

const menu = $("menu");
let opener = null;

// `items` are [label, action, danger]; empty ones are left out. `at` is a button or a mouse event, and `top` goes
// above the items.
export function openMenu(at, items, top = null) {
  opener = document.activeElement;
  menu.replaceChildren(
    ...(top ? [top] : []),
    ...items.filter(Boolean).map(([label, act, danger]) => {
      const button = el("button", danger ? "danger" : "", label);
      button.type = "button";
      button.role = "menuitem";
      button.addEventListener("click", () => {
        menu.hidePopover();
        act();
      });
      return button;
    }),
  );
  menu.showPopover();
  // Kept as numbers, because the button may be drawn again while the menu is open.
  const box = at instanceof Element ? at.getBoundingClientRect() : null;
  const put = () => placeMenu(box, at);
  put();
  top?.addEventListener("grown", put);
  (menu.querySelector(":scope > button") ?? menu.querySelector("button")).focus();
}

export const closeMenu = () => menu.hidePopover();

function placeMenu(box, at) {
  const { width, height } = menu.getBoundingClientRect();
  const left = box ? (box.left + width > innerWidth - 8 ? box.right - width : box.left) : at.clientX;
  const top = box ? box.bottom + 4 : at.clientY;
  menu.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
}

menu.addEventListener("keydown", (event) => {
  const items = [...menu.querySelectorAll("button")];
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (event.key === "Tab") menu.hidePopover();
  if (!step) return;
  event.preventDefault();
  items.at((items.indexOf(document.activeElement) + step) % items.length).focus();
});
menu.addEventListener("toggle", (event) => {
  if (event.newState === "closed" && document.activeElement === document.body) opener?.focus();
});

// ---- Questions and notices ----

// Asks before something that cannot be undone. Resolves to true, false or, for the second button, "other".
export function sure(title, text, yes, other = "") {
  const dialog = $("sure");
  $("sure-title").textContent = title;
  $("sure-text").textContent = text;
  $("sure-yes").textContent = yes;
  // A second way to say yes, for the few questions that have one.
  $("sure-other").hidden = !other;
  $("sure-other").textContent = other;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    const answers = { yes: true, other: "other" };
    dialog.addEventListener("close", () => resolve(answers[dialog.returnValue] ?? false), { once: true });
  });
}

let fading;
export function toast(text) {
  $("toast").textContent = text;
  clearTimeout(fading);
  fading = setTimeout(() => ($("toast").textContent = ""), 4500);
}

// Whether something is open that Esc should close first.
export const covered = () => menu.matches(":popover-open") || Boolean(document.querySelector("dialog[open]"));

// ---- Rows ----

// A row in a list of people: picture, name, a line below, and whatever goes at the right.
export function personRow(draw, person, line, ...extra) {
  const row = el("button", "contact");
  row.type = "button";
  const picture = el("span", "avatar");
  picture.setAttribute("aria-hidden", "true");
  draw(picture, person);
  row.append(picture, el("strong", "", person.name), line instanceof Node ? line : el("span", "last", line), ...extra);
  return row;
}

export function iconButton(name, label, act) {
  const button = el("button", "icon");
  button.type = "button";
  button.ariaLabel = button.title = label;
  button.append(icon(name));
  button.addEventListener("click", act);
  return button;
}
