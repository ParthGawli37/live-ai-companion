// Choosing a picture for someone: a photo found here, a drawing, a file, or one dragged or pasted in.
// Then the face is framed by moving and zooming the picture. It is sent to the app's own server and
// nowhere else.
import { el, icon } from "./format.js";
import { findThem, photoFile, photosOf } from "./lookup.js";

const SIDE = 400; // pictures are saved as squares of this many pixels
const WHOLE = 1600; // the longest side of a picture that is kept whole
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

// ---- A picture over the whole screen (gallery.js) ----

const MOST_ZOOM = 5;

// Where a zoomed picture may be: never so far that there is an empty edge next to it.
export function within({ x, y, zoom }, box, picture) {
  const inside = (at, all, shown) => {
    const room = Math.max(0, (shown * zoom - all) / 2);
    return Math.min(room, Math.max(-room, at)) || 0;
  };
  return { x: inside(x, box.width, picture.width), y: inside(y, box.height, picture.height), zoom };
}

// Zooms around a point, seen from the middle of the box, so that what is under it stays there.
export function zoomAt({ x, y, zoom }, to, point) {
  const next = Math.min(MOST_ZOOM, Math.max(1, to));
  const by = next / zoom;
  return { x: point.x - (point.x - x) * by, y: point.y - (point.y - y) * by, zoom: next };
}

// ---- Choosing one ----

const picturesIn = (data) => [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

// Painting it again also drops what cameras hide in a file, such as the place it was taken.
function painted(image, { x, y, width, height }, wide, high) {
  const canvas = Object.assign(el("canvas"), { width: wide, height: high });
  const pen = canvas.getContext("2d");
  pen.imageSmoothingQuality = "high";
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, wide, high);
  pen.drawImage(image, x, y, width, height);
  return canvas;
}
function whole(image) {
  const scale = Math.min(1, WHOLE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = painted(image, { x: 0, y: 0, width, height }, width, height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
}
const face = (image, at) => {
  const by = SIDE / VIEW;
  return painted(image, { x: at.x * by, y: at.y * by, width: at.width * by, height: at.height * by }, SIDE, SIDE).toDataURL("image/jpeg", 0.88);
};
// A picture file as it is saved: the whole of it, and its middle as the face.
export async function cut(file) {
  const image = await createImageBitmap(file);
  try {
    return { picture: await whole(image), face: face(image, start(image)) };
  } finally {
    image.close();
  }
}
const button = (kind, text, act) => {
  const node = el("button", kind, text);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
};

const imagesOf = (name) => `https://www.google.com/search?udm=2&q=${encodeURIComponent(name)}`;

// The picture that was copied last, from the phone in the app and from the browser elsewhere.
const canPaste = () => Boolean(globalThis.TalkVerseApp?.pasted ?? navigator.clipboard?.read);
async function copied() {
  const app = globalThis.TalkVerseApp;
  if (app?.pasted) {
    const address = app.pasted();
    return address ? (await fetch(address)).blob() : null;
  }
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find((one) => one.startsWith("image/"));
    if (type) return item.getType(type);
  }
  return null;
}

async function drawn(who) {
  const response = await fetch("/api/personalities/draw", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: who.name, source: who.source ?? "", about: who.about ?? "", route: who.route ?? null }),
  });
  if (response.ok) return response.blob();
  const { detail } = await response.json().catch(() => ({}));
  throw new Error(typeof detail === "string" ? detail : "The picture could not be made. Try again.");
}

// Gives a list of { picture, face } as JPEG data addresses: the whole picture and the framed square.
// It is empty when the window is closed without choosing. One picture is framed by hand. With
// `several` more can be chosen at once, which are framed by themselves. `who` is whose photos can be
// found: someone from lookup.js, or { name, kind, source }, where `kind` is person, character or nobody.
// A photo from there also has its `credit`.
export function pickPicture(name, { files = [], several = false, who = null } = {}) {
  const dialog = el("dialog");
  dialog.id = "picture-picker";
  dialog.setAttribute("aria-labelledby", "picker-title");
  const title = el("h2", "", `Picture for ${name}`);
  title.id = "picker-title";
  const hint = el("p", "hint");
  hint.setAttribute("role", "status");
  let image = null;
  let at = null;
  let credit;
  const result = [];

  const input = Object.assign(el("input"), { type: "file", accept: "image/*", multiple: several });
  const choose = el("label", "plain");
  choose.append(icon("camera"), several ? "Choose files" : "Choose a file", input);
  const drop = el("div", "drop");
  drop.append(
    el("strong", "", several ? "Drag pictures here" : "Drag a picture here"),
    el("p", "", "Or copy a picture and press Ctrl+V."),
    choose,
  );

  // Ways that need no file.
  const ways = el("div", "buttons ways");
  const photos = el("div", "photos");
  const ticked = new Map(); // photo → its button
  const add = button("main", "", () => takeTicked());
  add.hidden = true;
  const wait = async (node, text, act) => {
    const before = node.textContent;
    node.disabled = true;
    node.textContent = text;
    hint.textContent = "";
    try {
      await act();
    } catch (error) {
      if (error.name === "NotAllowedError") hint.textContent = "The browser did not allow that. Use Ctrl+V, or choose a file.";
      else hint.textContent = error.message;
    } finally {
      node.disabled = false;
      node.textContent = before;
    }
  };
  async function take(photo, node) {
    if (several) {
      if (!ticked.delete(photo)) ticked.set(photo, node);
      node.setAttribute("aria-pressed", ticked.has(photo));
      add.hidden = !ticked.size;
      add.textContent = ticked.size === 1 ? "Add 1 photo" : `Add ${ticked.size} photos`;
      return;
    }
    hint.textContent = "";
    node.classList.add("loading");
    try {
      await open([await photoFile(photo)], photo.credit);
    } catch (error) {
      hint.textContent = error.message;
    }
    node.classList.remove("loading");
  }
  const takeTicked = () =>
    wait(add, "Adding…", async () => {
      const all = await Promise.allSettled([...ticked.keys()].map(async (photo) => ({ file: await photoFile(photo), credit: photo.credit })));
      const ready = all.filter(({ status }) => status === "fulfilled").map(({ value }) => value);
      if (!ready.length) throw all[0].reason;
      result.push(...ready);
      dialog.close();
    });
  if (who && who.kind !== "nobody") {
    const find = button("plain", "Find photos", () =>
      wait(find, "Looking…", async () => {
        const list = await photosOf(await findThem(who));
        if (!list.length) throw new Error(`There are no free photos of ${name}. Search the web for one, copy it and press Paste.`);
        ticked.clear();
        add.hidden = true;
        photos.replaceChildren(...photoButtons(list, take));
      }));
    ways.append(find);
  }
  if (who && who.kind !== "person") {
    const draw = button("plain", "Draw one", () => wait(draw, "Drawing…", async () => open([await drawn(who)])));
    ways.append(draw);
  }
  if (canPaste()) {
    const put = button("plain", "Paste", () =>
      wait(put, "Pasting…", async () => {
        const picture = await copied();
        if (!picture) throw new Error("No picture was copied. Hold a picture in your browser, choose Copy image, then press Paste here.");
        await open([picture]);
      }));
    ways.append(put);
  }
  const web = Object.assign(el("a", "", "Search Google Images"), {
    href: imagesOf([who?.name ?? name, who?.source].filter(Boolean).join(" ")), target: "_blank", rel: "noreferrer",
  });
  const elsewhere = el("p", "elsewhere");
  elsewhere.append(web, canPaste() ? ", copy a picture there and press Paste." : ", copy a picture there and paste it here.");

  const canvas = Object.assign(el("canvas"), { width: VIEW * 2, height: VIEW * 2, tabIndex: 0 });
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Your picture. Move it with the arrow keys, zoom with plus and minus.");
  const zoom = Object.assign(el("input"), { type: "range", min: 1, max: ZOOM, step: 0.01 });
  const zooming = el("label", "zoom", "Zoom");
  zooming.append(zoom);
  const save = button("main", "Save", () => {
    result.push({ picture: whole(image), face: face(image, at), credit });
    dialog.close();
  });
  const frame = el("div", "framing");
  frame.append(canvas, el("p", "", "Drag to move it. Zoom until the face fills the circle."), zooming);
  const buttons = el("div", "buttons");
  buttons.append(
    button("plain", "Cancel", () => dialog.close()),
    add,
    save,
  );
  dialog.append(title, ways, photos, drop, frame, hint, elsewhere, buttons);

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
    drop.hidden = ways.hidden = photos.hidden = elsewhere.hidden = Boolean(image);
    frame.hidden = save.hidden = !image;
  }
  async function open(all, from) {
    if (several && all.length > 1) {
      result.push(...all.map((file) => ({ file })));
      return dialog.close();
    }
    const [picked] = all;
    if (!picked) {
      hint.textContent = "That was not a picture. Right-click it, choose Copy image, then press Ctrl+V here.";
      return;
    }
    try {
      const opened = await createImageBitmap(picked);
      image?.close();
      image = opened;
      credit = from;
    } catch {
      hint.textContent = "That picture could not be opened. Try a JPG or PNG.";
      return;
    }
    hint.textContent = "";
    step();
    show(start(image));
    canvas.focus({ preventScroll: true });
  }

  input.addEventListener("change", () => input.files.length && open([...input.files]));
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
    open(picturesIn(event.dataTransfer));
  });
  const paste = (event) => {
    event.preventDefault();
    open(picturesIn(event.clipboardData));
  };
  document.addEventListener("paste", paste);

  step();
  document.body.append(dialog);
  dialog.showModal();
  if (files.length) open(files);
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      document.removeEventListener("paste", paste);
      image?.close();
      dialog.remove();
      resolve(result);
    }, { once: true });
  });
}

// The photos that were found, to tap. `take` gets the photo and its button.
export const photoButtons = (list, take) =>
  list.map((photo) => {
    const node = button("", "", () => take(photo, node));
    const image = Object.assign(el("img"), { src: photo.small, alt: photo.credit.title, loading: "lazy", decoding: "async" });
    image.addEventListener("error", () => node.remove());
    node.title = `${photo.credit.title}, by ${photo.credit.author}, ${photo.credit.license}`;
    node.append(image);
    return node;
  });

// Lets a picture be dropped straight onto `node`. `take` gets the picture files, which may be none.
export function dropOn(node, take) {
  node.addEventListener("dragover", (event) => {
    event.preventDefault();
    node.classList.add("over");
  });
  node.addEventListener("dragleave", () => node.classList.remove("over"));
  node.addEventListener("drop", (event) => {
    event.preventDefault();
    node.classList.remove("over");
    take(picturesIn(event.dataTransfer));
  });
}
