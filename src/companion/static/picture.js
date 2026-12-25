// Choosing a picture for someone: from a file, by dragging it in or by pasting it. Then the face is
// framed by moving and zooming the picture. It is sent to this computer's own server and nowhere else.
import { el, icon } from "./format.js";

const SIDE = 400; // pictures are saved as squares of this many pixels
const VIEW = 288; // the size of the square on the screen
const ZOOM = 6;

// The part of the picture that is shown: its size on the screen for a zoom, kept inside the edges.
export function placed(image, { x, y, zoom }, view = VIEW) {
  const scale = (view / Math.min(image.width, image.height)) * zoom;
  const width = image.width * scale;
  const height = image.height * scale;
  const inside = (at, size) => Math.min(0, Math.max(view - size, at));
  return { x: inside(x, width), y: inside(y, height), width, height, zoom };
}

// Zooms around a point, so that what is under it stays there.
export function zoomed(image, at, zoom, point = { x: VIEW / 2, y: VIEW / 2 }, view = VIEW) {
  const next = Math.min(ZOOM, Math.max(1, zoom));
  const by = next / at.zoom;
  return placed(image, { x: point.x - (point.x - at.x) * by, y: point.y - (point.y - at.y) * by, zoom: next }, view);
}

// Faces are usually nearer the top, so a tall picture starts a little above its middle.
export function start(image, view = VIEW) {
  const { width, height } = placed(image, { x: 0, y: 0, zoom: 1 }, view);
  return placed(image, { x: (view - width) / 2, y: (view - height) / 4, zoom: 1 }, view);
}

const pictureIn = (data) => [...(data?.files ?? [])].find((file) => file.type.startsWith("image/"));
const button = (kind, text, act) => {
  const node = el("button", kind, text);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
};

// Gives the framed picture as a JPEG data address, or null when it is closed without choosing.
export function pickPicture(name, file) {
  const dialog = el("dialog");
  dialog.id = "picture-picker";
  dialog.setAttribute("aria-labelledby", "picker-title");
  const title = el("h2", "", `Picture for ${name}`);
  title.id = "picker-title";
  const hint = el("p", "hint");
  hint.setAttribute("role", "status");
  let image = null;
  let at = null;
  let result = null;

  const input = Object.assign(el("input"), { type: "file", accept: "image/*" });
  const choose = el("label", "plain");
  choose.append(icon("camera"), "Choose a file", input);
  const drop = el("div", "drop");
  drop.append(
    el("strong", "", "Drag a picture here"),
    el("p", "", "Or copy a picture and press Ctrl+V."),
    choose,
  );

  const canvas = Object.assign(el("canvas"), { width: VIEW * 2, height: VIEW * 2, tabIndex: 0 });
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Your picture. Move it with the arrow keys, zoom with plus and minus.");
  const zoom = Object.assign(el("input"), { type: "range", min: 1, max: ZOOM, step: 0.01 });
  const zooming = el("label", "zoom", "Zoom");
  zooming.append(zoom);
  const save = button("main", "Save", () => {
    const small = Object.assign(el("canvas"), { width: SIDE, height: SIDE });
    paint(small, SIDE / VIEW);
    result = small.toDataURL("image/jpeg", 0.88);
    dialog.close();
  });
  const frame = el("div", "framing");
  frame.append(canvas, el("p", "", "Drag to move it. Zoom until the face fills the circle."), zooming);
  const buttons = el("div", "buttons");
  buttons.append(
    button("plain", "Cancel", () => dialog.close()),
    save,
  );
  dialog.append(title, drop, frame, hint, buttons);

  function paint(on, scale) {
    const pen = on.getContext("2d");
    pen.imageSmoothingQuality = "high";
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, on.width, on.height);
    pen.drawImage(image, at.x * scale, at.y * scale, at.width * scale, at.height * scale);
  }
  function show(next) {
    at = next;
    zoom.value = at.zoom;
    paint(canvas, canvas.width / VIEW);
  }
  function step() {
    drop.hidden = Boolean(image);
    frame.hidden = save.hidden = !image;
  }
  async function open(picked) {
    if (!picked) {
      hint.textContent = "That was not a picture. Right-click it, choose Copy image, then press Ctrl+V here.";
      return;
    }
    try {
      const opened = await createImageBitmap(picked);
      image?.close();
      image = opened;
    } catch {
      hint.textContent = "That picture could not be opened. Try a JPG or PNG.";
      return;
    }
    hint.textContent = "";
    step();
    show(start(image));
    canvas.focus({ preventScroll: true });
  }

  input.addEventListener("change", () => input.files[0] && open(input.files[0]));
  zoom.addEventListener("input", () => show(zoomed(image, at, Number(zoom.value))));
  let held = null;
  canvas.addEventListener("pointerdown", (event) => {
    canvas.setPointerCapture(event.pointerId);
    held = { x: at.x - event.clientX, y: at.y - event.clientY };
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!canvas.hasPointerCapture(event.pointerId)) return;
    show(placed(image, { x: held.x + event.clientX, y: held.y + event.clientY, zoom: at.zoom }));
  });
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    show(zoomed(image, at, at.zoom * Math.exp(-event.deltaY / 500), { x: event.offsetX, y: event.offsetY }));
  }, { passive: false });
  canvas.addEventListener("keydown", (event) => {
    const [x, y] = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[event.key] ?? [0, 0];
    const by = { "+": 1.1, "=": 1.1, "-": 1 / 1.1 }[event.key];
    if (!x && !y && !by) return;
    event.preventDefault();
    show(by ? zoomed(image, at, at.zoom * by) : placed(image, { x: at.x + x, y: at.y + y, zoom: at.zoom }));
  });
  dialog.addEventListener("dragover", (event) => {
    event.preventDefault();
    drop.classList.add("over");
  });
  dialog.addEventListener("dragleave", () => drop.classList.remove("over"));
  dialog.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("over");
    open(pictureIn(event.dataTransfer));
  });
  const paste = (event) => {
    event.preventDefault();
    open(pictureIn(event.clipboardData));
  };
  document.addEventListener("paste", paste);

  step();
  document.body.append(dialog);
  dialog.showModal();
  if (file) open(file);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      document.removeEventListener("paste", paste);
      image?.close();
      dialog.remove();
      resolve(result);
    }, { once: true });
  });
}

// Lets a picture be dropped straight onto `node`. `take` gets the file, or undefined for anything else.
export function dropOn(node, take) {
  node.addEventListener("dragover", (event) => {
    event.preventDefault();
    node.classList.add("over");
  });
  node.addEventListener("dragleave", () => node.classList.remove("over"));
  node.addEventListener("drop", (event) => {
    event.preventDefault();
    node.classList.remove("over");
    take(pictureIn(event.dataTransfer));
  });
}
