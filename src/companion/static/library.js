// The pictures saved for one person: a card in their profile to add, label, crop and remove them.
import { el, icon } from "./format.js";
import { isReal } from "./bonds.js";
import { sure, toast } from "./panels.js";
import { closeGallery, openGallery, toSave, toShare } from "./gallery.js";
import { cut, pickPicture } from "./picture.js";
import { openStore } from "./store.js";

const USES = [
  ["both", "Profile and Status"],
  ["profile", "Profile picture only"],
  ["status", "Status only"],
];

async function ask(method, path, body) {
  const response = await fetch(`/api/library/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (response.ok) return;
  const { detail } = await response.json().catch(() => ({}));
  throw new Error(typeof detail === "string" ? detail : "That could not be saved.");
}

const path = (person, picture) => [person.id, picture].filter(Boolean).map(encodeURIComponent).join("/");
const data = (address) => address.split(",")[1];

// ---- Adding pictures ----

// A picture shows at once and is saved behind it. Until then it waits in the browser, so nothing is
// lost when the app is closed or there is no signal. Each is { id, person, use, show, picture, face }:
// `picture` is a blob and `face` a data address. In this page `address` shows it, and `links` are its
// addresses on the server once it is there.
const store = openStore("saving", ["pictures"]);
const AT_ONCE = 3_000_000; // letters in one request; the host allows 4.5 MB
const waiting = new Map(); // id → picture
const added = new Map(); // the same, once it is saved; its own addresses need no loading
let redraw = async () => {};
let sending = null;
let again;

const newId = () => [...crypto.getRandomValues(new Uint8Array(6))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

// Takes the pictures that were still waiting when the app was closed.
export async function startWaiting(draw) {
  redraw = draw;
  const kept = await store("readonly", "pictures", (list) => list.getAll()).catch(() => []);
  for (const one of kept) waiting.set(one.id, { ...one, address: URL.createObjectURL(one.picture) });
  globalThis.addEventListener("online", sendWaiting);
}

// Adds the pictures that are still on their way to `people`, as if they were saved.
export function withWaiting(people) {
  for (const person of people) {
    const { library } = person;
    if (!library) continue;
    library.pictures = library.pictures.filter((one) => !one.waiting);
    for (const one of library.pictures) {
      const own = waiting.get(one.id) ?? added.get(one.id);
      if (!own) continue;
      own.links ??= { face: one.face, whole: one.whole };
      // Loading what is already in this page would only take time. A new crop does come from the server.
      if (own.links.face === one.face) one.face = own.face;
      if (own.links.whole === one.whole) one.whole = own.address;
      if (library.shown === one.id && person.picture === own.links.face) person.picture = own.face;
    }
    for (const one of waiting.values()) {
      if (one.person !== person.id || library.pictures.some(({ id }) => id === one.id)) continue;
      const face = one.face ?? one.address;
      library.pictures.push({ id: one.id, use: one.use, note: "", face, whole: one.address, waiting: true });
      if (!one.show && (!library.switch || library.shown)) continue;
      library.shown = one.id;
      person.picture = face;
    }
  }
  return people;
}

// Asks for pictures and adds them.
export async function addPictures(person, { files, several = true, show = false } = {}) {
  const who = { kind: isReal(person) ? "person" : person.character_from ? "character" : "nobody", source: person.character_from, name: person.inspired_by || person.name, about: person.inspired_by ? "" : person.summary };
  await keepPictures(person, await pickPicture(person.name, { files, several, who }), { show });
}

// The same for pictures that were chosen already, as pickPicture gives them. One with `show` goes on
// the profile.
export async function keepPictures(person, chosen, { show = false } = {}) {
  const all = chosen.map(({ file, picture, face, credit, ...one }) => ({
    id: newId(), person: person.id, use: show ? "profile" : "both", show: one.show ?? show, face, credit,
    address: face ?? URL.createObjectURL(file), make: () => (file && face ? cut(file).then((made) => ({ ...made, face })) : file ? cut(file) : picture.then((blob) => ({ picture: blob, face }))),
  }));
  if (!all.length) return;
  for (const one of all) waiting.set(one.id, one);
  await redraw({ load: false });
  let failed = 0;
  for (const one of all) {
    try {
      const { make, ...rest } = one;
      Object.assign(one, await make());
      const { address, ...kept } = { ...rest, picture: one.picture, face: one.face };
      await store("readwrite", "pictures", (list) => list.put(kept, one.id)).catch(() => {});
      one.address = URL.createObjectURL(one.picture);
      if (address.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(address), 30_000);
      sendWaiting(); // the first ones go while the others are made ready
    } catch {
      failed += 1;
      waiting.delete(one.id);
    }
  }
  if (failed) {
    toast(failed === 1 ? "One picture could not be opened. Try JPG or PNG." : `${failed} pictures could not be opened. Try JPG or PNG.`);
    await redraw().catch(() => {});
  }
}

const letters = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(data(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

const drop = (ones) => Promise.all(ones.map((one) => {
  waiting.delete(one.id);
  return store("readwrite", "pictures", (list) => list.delete(one.id)).catch(() => {});
}));

// Sends some of the waiting pictures of one person. One request at a time, so that the server never
// saves two lists at once.
async function sendSome() {
  const ready = [...waiting.values()].filter((one) => one.picture);
  const mine = [];
  const pictures = [];
  let room = AT_ONCE;
  for (const one of ready.filter(({ person }) => person === ready[0].person)) {
    const [picture, face] = [await letters(one.picture), data(one.face)];
    room -= picture.length + face.length;
    if ((room < 0 && mine.length) || mine.length === 20) break;
    mine.push(one);
    pictures.push({ id: one.id, picture, face, use: one.use, show: one.show, credit: one.credit });
  }
  const response = await fetch(`/api/library/${encodeURIComponent(mine[0].person)}/several`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pictures }),
  });
  if (response.status === 401 || response.status >= 500) throw new Error("not now");
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({}));
    toast(typeof detail === "string" ? detail : "That picture could not be saved.");
    await drop(mine);
    return redraw();
  }
  for (const one of mine) added.set(one.id, one);
  await drop(mine);
  await redraw().catch(() => {});
  await Promise.all(mine.map(keepHere)).catch(() => {});
}

// Puts a saved picture where sw.js keeps pictures, so this device never has to load it.
async function keepHere({ links, face, picture }) {
  if (!links || !navigator.serviceWorker?.controller) return;
  const cache = await caches.open("talkverse-1");
  const headers = { "Content-Type": "image/jpeg" };
  await cache.put(links.face, new Response(await (await fetch(face)).blob(), { headers }));
  await cache.put(links.whole, new Response(picture, { headers }));
}

export function sendWaiting() {
  clearTimeout(again);
  sending ??= (async () => {
    await null; // so that `sending` is set before it is cleared
    try {
      while ([...waiting.values()].some((one) => one.picture)) await sendSome();
    } catch {
      again = setTimeout(sendWaiting, 20_000); // no signal, or the server is busy
    } finally {
      sending = null;
    }
  })();
  return sending;
}

// Before signing out, which deletes everything on this device.
export async function allSaved() {
  await sendWaiting();
  if (waiting.size) throw new Error("not saved");
}

// Asks the server to give everyone who is due another profile picture. True when someone changed.
export async function turnPictures() {
  try {
    const response = await fetch("/api/library/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return response.ok && (await response.json()).changed.length > 0;
  } catch {
    return false; // The app is not running, which the chats already say.
  }
}

const button = (kind, text, act) => {
  const node = el("button", kind, text);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
};

// `status` posts an update with a new picture, `postSaved` one with a saved picture, and `route` is the service that answers.
// `changed` is called after every change, to load the person again.
export function pictureCard(person, changed, { status, postSaved, route, forward }) {
  const { pictures, switch: turning, shown } = person.library;
  const card = el("div", "card library");
  const run = async (act) => {
    try {
      await act();
      await changed();
    } catch (error) {
      toast(error.message);
    }
  };

  const shelf = el("div", "shelf");
  for (const saved of pictures) {
    const one = button("", "", () => openSaved(person, saved, { run, route, forward }));
    const image = Object.assign(el("img"), { src: saved.face, alt: "", decoding: "async" });
    one.append(image);
    one.disabled = Boolean(saved.waiting);
    const label = saved.waiting ? "Saving…" : saved.id === shown ? "On profile" : saved.use === "status" ? "Status" : "";
    if (label) one.append(el("span", "", label));
    one.ariaLabel = [saved.note || `Picture ${pictures.indexOf(saved) + 1}`, label].filter(Boolean).join(", ");
    shelf.append(one);
  }
  const add = button("add", "", () => addPictures(person));
  add.append(icon("camera"), "Add");
  add.ariaLabel = "Add pictures";
  shelf.append(add);

  const about = pictures.length
    ? "Tap a picture to see it large, save or share it, or choose where it is used."
    : "Save a few pictures here. They take turns as the profile picture, and go up in Status.";
  card.append(el("h3", "", "Pictures"), el("p", "", about), shelf);

  if (pictures.length) {
    const flip = Object.assign(el("input"), { type: "checkbox", checked: turning });
    flip.setAttribute("role", "switch");
    flip.addEventListener("change", () => run(() => ask("PUT", path(person), { switch: flip.checked })));
    const words = el("span");
    words.append(
      el("strong", "", "Change the profile picture by itself"),
      el("small", "", turning ? "Every one to three days, picked at random" : "Off: the picture stays as it is"),
    );
    const row = el("label", "switch");
    row.append(words, flip);
    card.append(row);
  }
  const poster = (text, busy, act, kind) => {
    const node = button("plain", text, async () => {
      node.disabled = true;
      node.textContent = busy;
      const problem = await act(person.id);
      toast(problem || `${person.name} posted a ${kind} picture. It is under Status.`);
      node.disabled = false;
      node.textContent = text;
    });
    return node;
  };
  const make = poster("Post a new Status picture", "Making it…", status, "new");
  const how = isReal(person)
    ? "Drawn by AI: a scene that fits a thought, never with the real person in it."
    : pictures.some((p) => p.model)
      ? "Drawn by AI in a new scene and pose, after their saved drawings."
      : "Drawn by AI in a new scene and pose. To keep their look, save a drawing of them. Photos only go up as they are.";
  if (pictures.some((p) => p.use !== "profile")) {
    card.append(poster("Post a saved picture to Status", "Posting it…", postSaved, "saved"));
  }
  card.append(make, el("p", "", how));
  return card;
}

// One of the saved pictures over the whole screen, with the others next to it.
function openSaved(person, saved, { run, route, forward }) {
  const gone = new Set();
  const photo = (one) => {
    const name = `${person.name}.jpg`;
    const { shown } = person.library;
    return {
      key: one.id, name: person.name, text: one.note, soon: one.face,
      about: one.id === shown ? "On profile" : USES.find(([use]) => use === one.use)?.[1] ?? "",
      address: async () => one.whole,
      tools: [["sent-on", "Forward", () => forward(one.whole, name)]],
      buttons: [
        one.id !== shown && one.use !== "status" && ["person", "Set as profile picture", async () => {
          await run(async () => {
            await ask("PUT", path(person), { shown: one.id });
            person.library.shown = one.id;
            toast("This is the profile picture now");
          });
        }],
        ["pencil", "Edit", () => (closeGallery(), edit(person, one, run, route))],
      ],
      menu: [
        toSave(async () => one.whole, name),
        toShare(async () => (await fetch(one.whole)).blob().catch(() => null), name),
        ["Delete", async () => {
          if (!(await sure("Delete this picture?", "It is deleted from TalkVerse. A Status photo made with it goes too.", "Delete"))) return;
          await run(async () => {
            await ask("DELETE", path(person, one.id));
            gone.add(one.id);
          });
        }, true],
      ],
    };
  };
  openGallery(() => person.library.pictures.filter((one) => !one.waiting && !gone.has(one.id)).map(photo), saved.id);
}

function edit(person, saved, run, route) {
  const dialog = el("dialog");
  dialog.id = "picture-editor";
  dialog.setAttribute("aria-labelledby", "editor-title");
  const title = el("h2", "", `Picture for ${person.name}`);
  title.id = "editor-title";
  const image = Object.assign(el("img"), { src: saved.whole, alt: "" });
  image.style.background = `url("${saved.face}") center / cover`; // until it is there

  const use = el("select");
  use.append(...USES.map(([value, text]) => Object.assign(el("option", "", text), { value, selected: value === saved.use })));
  const useRow = el("label", "", "Use it for");
  useRow.append(use);
  const note = Object.assign(el("input"), { type: "text", maxLength: 200, value: saved.note, autocomplete: "off" });
  const noteRow = el("label", "", "Note for captions (optional)");
  noteRow.append(note, el("small", "", "Say what is in the picture, so a Status caption can fit it. The caption is written from the note alone, not from the picture."));

  const model = Object.assign(el("input"), { type: "checkbox", checked: Boolean(saved.model) });
  model.setAttribute("role", "switch");
  const modelRow = el("label", "switch");
  const modelWords = el("span");
  modelWords.append(
    el("strong", "", "Draw new Status pictures after this"),
    el("small", "", "This turns on by itself for drawings, never for photos. A picture for Status is sent once to the service that answers, to check it, and a drawing also to Cloudflare each time. Switch it off to stop that."),
  );
  modelRow.append(modelWords, model);

  const then = (act) => () => {
    dialog.close();
    run(act);
  };
  const details = async () => {
    await ask("PUT", path(person, saved.id), { use: use.value, note: note.value });
    if (model.checked === Boolean(saved.model)) return;
    if (model.checked) toast("Checking that it is a drawing…");
    const response = await fetch(`/api/library-model/${path(person, saved.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ yes: model.checked, route: route() }),
    });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).reason ?? "That could not be saved.");
    if (model.checked) toast("New Status pictures will look like this one");
  };
  const show = (choice) => then(async () => {
    await details();
    await ask("PUT", path(person), { shown: saved.id, ...choice });
  });
  const more = el("div", "buttons more");
  if (saved.id !== person.library.shown && saved.use !== "status") {
    more.append(button("plain", "Show now", show({})));
  }
  if (saved.use !== "status") {
    more.append(button("plain", "Keep this one", show({ switch: false })));
  }
  more.append(
    button("plain", "Crop", then(async () => {
      const file = await (await fetch(saved.whole)).blob();
      const [again] = await pickPicture(person.name, { files: [file] });
      if (again) await ask("PUT", path(person, saved.id), { face: data(again.face) });
    })),
    button("plain danger", "Remove", async () => {
      if (!(await sure("Remove this picture?", "It is deleted from TalkVerse. A Status photo made with it goes too.", "Remove"))) return;
      then(() => ask("DELETE", path(person, saved.id)))();
    }),
  );
  const buttons = el("div", "buttons");
  buttons.append(
    button("plain", "Cancel", () => dialog.close()),
    button("main", "Save", then(details)),
  );
  dialog.append(title, image, more, useRow, noteRow, ...(isReal(person) ? [] : [modelRow]), buttons);
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
