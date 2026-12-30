// Pictures over the whole screen, as in any messenger: swipe to the next one, pinch or double tap to
// zoom, and pull down to close. What can be done with a picture comes with it.
import { saveAddress, shareBlob } from "./file-view.js";
import { el, icon } from "./format.js";
import { iconButton, openMenu } from "./panels.js";
import { within, zoomAt } from "./picture.js";

const PULL = 110; // how far down a picture is pulled to close it

const NONE = { x: 0, y: 0, zoom: 1 };
let list = null; // gives the pictures again, after something was done with one
let items = [];
let at = 0;
let view = NONE;

const dialog = globalThis.document?.getElementById("gallery");
const part = (name) => dialog.querySelector(`.${name}`);
const slide = (i = at) => part("slides").children[i];

function put(next, smooth = false) {
  const box = part("slides").getBoundingClientRect();
  const image = slide()?.firstChild;
  if (!image) return;
  view = next.zoom > 1 ? within(next, box, { width: image.offsetWidth, height: image.offsetHeight }) : NONE;
  image.style.transition = smooth ? "transform 0.18s" : "";
  image.style.transform = view.zoom > 1 ? `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` : "";
  part("slides").classList.toggle("zoomed", view.zoom > 1);
}

// Loads the picture you look at, and the ones on both sides so that a swipe shows them at once.
function fill() {
  for (const i of [at, at + 1, at - 1]) {
    const image = slide(i)?.firstChild;
    if (!image || image.dataset.asked) continue;
    image.dataset.asked = "yes";
    const { address, soon, width, height } = items[i];
    if (soon) {
      image.style.background = `url("${soon}") center / cover`;
      if (width) image.style.aspectRatio = `${width} / ${height}`;
      image.classList.add("coming");
    }
    const arrived = () => {
      image.classList.remove("coming");
      image.style.background = image.style.aspectRatio = "";
    };
    image.addEventListener("load", arrived, { once: true });
    const missing = () => image.replaceWith(el("p", "file-note", "This picture is not on this device yet. Try again when you have signal."));
    image.addEventListener("error", missing, { once: true });
    address().then((found) => (found ? (image.src = found) : missing()), missing);
  }
}

// After doing something with a picture it may be gone, or show something else.
async function run(act) {
  await act();
  if (dialog.open) refresh();
}

function drawAround() {
  const item = items[at];
  part("who").replaceChildren(el("strong", "", item.name), el("small", "", item.about));
  part("tools").replaceChildren(
    ...(item.tools ?? []).filter(Boolean).map(([name, label, act, on]) => {
      const button = iconButton(name, label, () => run(act));
      button.classList.toggle("on", Boolean(on));
      return button;
    }),
    iconButton("dots", "More", (event) =>
      openMenu(event.currentTarget, [
        ...(item.menu ?? []).filter(Boolean).map(([label, act, danger]) => [label, () => run(act), danger]),
      ])),
  );
  part("words").textContent = item.text ?? "";
  part("below").replaceChildren(
    ...(item.buttons ?? []).filter(Boolean).map(([name, label, act]) => {
      const button = el("button", "plain");
      button.type = "button";
      button.append(icon(name), label);
      button.addEventListener("click", () => run(act));
      return button;
    }),
  );
  part("earlier").hidden = at === 0;
  part("later").hidden = at === items.length - 1;
  part("count").textContent = items.length > 1 ? `${at + 1} of ${items.length}` : "";
}

function go(to, smooth = false) {
  if (!items[to]) return;
  put(NONE);
  at = to;
  part("slides").scrollTo({ left: at * part("slides").clientWidth, behavior: smooth ? "smooth" : "instant" });
  fill();
  drawAround();
}

function refresh() {
  const { key } = items[at];
  const before = items.map((item) => item.key).join();
  items = list();
  if (!items.length) return dialog.close();
  const now = items.findIndex((item) => item.key === key);
  if (items.map((item) => item.key).join() !== before) {
    at = now < 0 ? Math.min(at, items.length - 1) : now;
    draw();
  } else drawAround();
}

function draw() {
  part("slides").replaceChildren(
    ...items.map(({ text, name }) => {
      const node = el("div");
      node.append(Object.assign(el("img"), { alt: text || `Picture, ${name}`, draggable: false }));
      return node;
    }),
  );
  go(at);
}

// `pictures` gives the pictures to go through, and `key` says which to start with. Each has
//   key, name, about (the line under the name), text (a caption),
//   address() that resolves to where the picture is, `soon` something small to show until then,
//   tools and buttons as [icon, label, action, whether it is on], and menu as [label, action, danger].
export function openGallery(pictures, key) {
  list = pictures;
  items = list();
  at = Math.max(0, items.findIndex((item) => item.key === key));
  if (!items.length) return;
  // Only what is inside an open dialog can be used.
  dialog.append(document.getElementById("menu"), document.getElementById("toast"));
  dialog.classList.remove("bare");
  if (!dialog.open) dialog.showModal();
  draw();
}
export const closeGallery = () => dialog?.open && dialog.close();

// The two things every picture can do. `file` resolves to its blob.
export const toSave = (address, name) => ["Save", async () => saveAddress(await address(), name)];
export const toShare = (file, name, text) => ["Share to another app", async () => shareBlob(await file(), name, text)];

function setUp() {
  const slides = part("slides");
  const middle = ({ clientX, clientY }) => {
    const box = slides.getBoundingClientRect();
    return { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 };
  };
  part("shut").addEventListener("click", () => dialog.close());
  part("earlier").addEventListener("click", () => go(at - 1, true));
  part("later").addEventListener("click", () => go(at + 1, true));
  dialog.addEventListener("close", () => {
    document.body.append(document.getElementById("menu"), document.getElementById("toast"));
    slides.replaceChildren();
    items = [];
    dialog.style.background = "";
  });
  dialog.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || event.target.closest("#menu")) return;
    event.preventDefault();
    go(at + step, true);
  });
  let resting;
  slides.addEventListener("scroll", () => {
    clearTimeout(resting);
    const now = Math.round(slides.scrollLeft / slides.clientWidth);
    if (now !== at && items[now]) {
      resting = setTimeout(() => {
        put(NONE);
        at = now;
        fill();
        drawAround();
      }, 60);
    }
  });
  addEventListener("resize", () => dialog.open && go(at));

  // One tap hides everything but the picture, two zoom.
  let tapped = 0;
  let waits;
  slides.addEventListener("click", (event) => {
    if (moved) return;
    clearTimeout(waits);
    if (Date.now() - tapped < 300) {
      tapped = 0;
      return put(view.zoom > 1 ? NONE : zoomAt(view, 2.5, middle(event)), true);
    }
    tapped = Date.now();
    waits = setTimeout(() => dialog.classList.toggle("bare"), 300);
  });
  slides.addEventListener("wheel", (event) => {
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    put(zoomAt(view, view.zoom * Math.exp(-event.deltaY / 400), middle(event)));
  }, { passive: false });

  // Dragging a zoomed picture with the mouse.
  let moved = false;
  let held = null;
  slides.addEventListener("pointerdown", (event) => {
    moved = false;
    if (event.pointerType === "mouse" && view.zoom > 1) held = { x: view.x - event.clientX, y: view.y - event.clientY };
  });
  addEventListener("pointermove", (event) => {
    if (!held) return;
    moved = true;
    put({ x: held.x + event.clientX, y: held.y + event.clientY, zoom: view.zoom });
  });
  addEventListener("pointerup", () => (held = null));

  // Fingers. The browser itself moves from one picture to the next, unless this stops it.
  let touch = null; // { view, middle, apart, pull }
  const spread = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const centre = (all) => middle({
    clientX: [...all].reduce((sum, one) => sum + one.clientX, 0) / all.length,
    clientY: [...all].reduce((sum, one) => sum + one.clientY, 0) / all.length,
  });
  const begin = ({ touches }) => {
    touch = touches.length ? { view, middle: centre(touches), apart: touches.length > 1 ? spread(touches) : 0, pull: 0 } : null;
  };
  slides.addEventListener("touchstart", (event) => {
    if (event.touches.length > 1) event.preventDefault();
    begin(event);
  }, { passive: false });
  slides.addEventListener("touchmove", (event) => {
    if (!touch) return;
    const now = centre(event.touches);
    const by = { x: now.x - touch.middle.x, y: now.y - touch.middle.y };
    if (touch.apart && event.touches.length > 1) {
      event.preventDefault();
      moved = true;
      const zoomed = zoomAt(touch.view, (touch.view.zoom * spread(event.touches)) / touch.apart, touch.middle);
      return put({ ...zoomed, x: zoomed.x + by.x, y: zoomed.y + by.y });
    }
    if (touch.view.zoom > 1) {
      event.preventDefault();
      moved = true;
      return put({ x: touch.view.x + by.x, y: touch.view.y + by.y, zoom: view.zoom });
    }
    if (!touch.pull && (by.y < 12 || by.y < Math.abs(by.x) * 1.5)) return;
    if (event.cancelable) event.preventDefault();
    moved = true;
    touch.pull = Math.max(1, by.y);
    slide().style.transform = `translateY(${touch.pull}px) scale(${1 - Math.min(0.3, touch.pull / 1500)})`;
    dialog.style.background = `rgb(0 0 0 / ${1 - Math.min(0.7, touch.pull / 500)})`;
  }, { passive: false });
  const end = (event) => {
    const pull = touch?.pull;
    if (pull) {
      slide().style.transform = dialog.style.background = "";
      if (pull > PULL && event.type === "touchend") return dialog.close();
    }
    begin(event); // the fingers that are still there
  };
  slides.addEventListener("touchend", end);
  slides.addEventListener("touchcancel", end);
}
if (dialog) setUp();
