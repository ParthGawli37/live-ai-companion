// Moving around: the panels on the left, menus, questions and short notices.
import { el, icon } from "./format.js";

const $ = (id) => document.getElementById(id);
const ROOTS = ["chats", "status-panel", "rewards-panel", "calls", "settings"]; // the ones with a button in the bar on the far left
let path = [];

export const place = () => path.at(-1);

function show(focus) {
  for (const panel of document.querySelectorAll(".panel")) panel.hidden = panel.id !== place();
  for (const button of document.querySelectorAll("#rail [data-go]")) {
    const here = button.dataset.go === (path.includes("profile") ? "profile" : path[0]);
    button.toggleAttribute("aria-current", here);
  }
  document.body.classList.remove("in-chat");
  const panel = $(place());
  if (focus) (panel.querySelector("[data-back]") ?? panel.querySelector("input, button"))?.focus();
  panel.dispatchEvent(new Event("shown"));
}

// Shows a panel. A panel that is already on the way here is returned to instead of added again.
export function go(id, { focus = true } = {}) {
  if (ROOTS.includes(id)) path = [];
  else if (!path.length) path = ["chats"];
  if (path.includes(id)) path.length = path.indexOf(id);
  path.push(id);
  show(focus);
}

// Returns false when there is nothing to go back to.
export function back() {
  if (path.length < 2) return false;
  path.pop();
  show(true);
  return true;
}

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-back]")) back();
  const to = event.target.closest("[data-go]")?.dataset.go;
  // The profile picture in the bar goes there directly, as the Settings button does.
  if (to === "profile") go("settings", { focus: false });
  if (to) go(to);
});

// ---- Menus ----

const menu = $("menu");
let opener = null;

// `items` are [label, action, danger]; empty ones are left out. `at` is a button or a mouse event.
export function openMenu(at, items) {
  opener = document.activeElement;
  menu.replaceChildren(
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
  const box = at instanceof Element ? at.getBoundingClientRect() : null;
  const { width, height } = menu.getBoundingClientRect();
  const left = box ? (box.left + width > innerWidth - 8 ? box.right - width : box.left) : at.clientX;
  const top = box ? box.bottom + 4 : at.clientY;
  menu.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
  menu.firstChild.focus();
}

menu.addEventListener("keydown", (event) => {
  const items = [...menu.children];
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (event.key === "Tab") menu.hidePopover();
  if (!step) return;
  event.preventDefault();
  items.at((items.indexOf(document.activeElement) + step) % items.length).focus();
});
menu.addEventListener("toggle", (event) => {
  if (event.newState === "closed" && document.activeElement === document.body) opener?.focus();
});

// ---- Questions and notices ----

// Asks before something that cannot be undone. Resolves to true or false.
export function sure(title, text, yes) {
  const dialog = $("sure");
  $("sure-title").textContent = title;
  $("sure-text").textContent = text;
  $("sure-yes").textContent = yes;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true });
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
