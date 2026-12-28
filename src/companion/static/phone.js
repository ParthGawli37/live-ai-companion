// What a phone does differently: its back button closes what is open instead of leaving the app, and
// holding a chat or a message opens its menu.
import { escape } from "./app.js";
import { closeMenu, go, place } from "./panels.js";

const PHONE = matchMedia("(hover: none) and (pointer: coarse)");
let armed = false; // whether there is a step in the browser's history for "back" to take
let mine = false; // whether that step was taken here and not by the person

const dialogs = () => [...document.querySelectorAll("dialog[open]")];
const menuOpen = () => document.getElementById("menu").matches(":popover-open");
const deep = () =>
  menuOpen() || dialogs().length > 0 || place() !== "chats" || document.body.classList.contains("in-chat");

function watch() {
  if (deep() === armed) return;
  armed = !armed;
  if (armed) history.pushState({ open: true }, "");
  else {
    mine = true;
    history.back();
  }
}

function backOne() {
  const dialog = dialogs().at(-1);
  if (menuOpen()) return closeMenu();
  if (dialog?.id === "call-screen") return; // a call only ends with its own button
  if (dialog) return dialog.close();
  if (!escape()) go("chats", { focus: false });
}

if (PHONE.matches) {
  addEventListener("popstate", () => {
    if (mine) return void (mine = false);
    armed = false;
    backOne();
    setTimeout(watch);
  });
  new MutationObserver(() => setTimeout(watch)).observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "open"],
  });
  document.getElementById("menu").addEventListener("toggle", () => setTimeout(watch));
  watch();

  // ---- Holding ----

  // The menu opens as the finger lifts, because lifting it would close one that is already open.
  const HOLD = 450;
  let held = null; // { target, x, y, timer, long }
  let lifted = 0;
  const drop = () => {
    clearTimeout(held?.timer);
    held = null;
  };
  document.addEventListener("touchstart", (event) => {
    drop();
    const target = event.touches.length === 1 && event.target.closest(".row, .bubble") && event.target;
    if (!target) return;
    const { clientX: x, clientY: y } = event.touches[0];
    const mine = (held = { target, x, y, long: false });
    mine.timer = setTimeout(() => {
      mine.long = true;
      navigator.vibrate?.(15);
    }, HOLD);
  }, { passive: true });
  document.addEventListener("touchmove", (event) => {
    const { clientX, clientY } = event.touches[0];
    if (held && Math.hypot(clientX - held.x, clientY - held.y) > 10) drop();
  }, { passive: true });
  document.addEventListener("touchcancel", drop);
  document.addEventListener("touchend", () => {
    const { long, target, x: clientX, y: clientY } = held ?? {};
    drop();
    if (!long) return;
    lifted = Date.now();
    setTimeout(() => {
      target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }));
    }, 50);
  });
  // Neither the browser's own menu nor a tap comes on top of it.
  document.addEventListener("contextmenu", (event) => {
    if (!event.isTrusted || !held) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener("click", (event) => {
    if (!event.isTrusted || Date.now() - lifted > 40) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}
