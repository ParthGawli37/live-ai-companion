// The pictures saved for one person: a card in their profile to add, label, crop and remove them.
import { el, icon } from "./format.js";
import { isReal } from "./bonds.js";
import { sure, toast } from "./panels.js";
import { pickPicture } from "./picture.js";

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

// Asks for pictures and saves them. Returns how many were added.
export async function addPictures(person, { files, several = true, show = false } = {}) {
  const chosen = await pickPicture(person.name, { files, several });
  let added = 0;
  try {
    for (const { picture, face } of chosen) {
      const use = show ? "profile" : "both";
      await ask("POST", path(person), { picture: data(picture), face: data(face), use, show });
      added += 1;
    }
  } catch (error) {
    toast(added ? `${added} added. ${error.message}` : error.message);
  }
  return added;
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
export function pictureCard(person, changed, { status, postSaved, route }) {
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
    const one = button("", "", () => edit(person, saved, run, route));
    const image = Object.assign(el("img"), { src: saved.face, alt: "", loading: "lazy" });
    one.append(image);
    const label = saved.id === shown ? "On profile" : saved.use === "status" ? "Status" : "";
    if (label) one.append(el("span", "", label));
    one.ariaLabel = [saved.note || `Picture ${pictures.indexOf(saved) + 1}`, label].filter(Boolean).join(", ");
    shelf.append(one);
  }
  const add = button("add", "", () => run(() => addPictures(person)));
  add.append(icon("camera"), "Add");
  add.ariaLabel = "Add pictures";
  shelf.append(add);

  const about = pictures.length
    ? "Click a picture to choose where it is used, crop it or remove it."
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

function edit(person, saved, run, route) {
  const dialog = el("dialog");
  dialog.id = "picture-editor";
  dialog.setAttribute("aria-labelledby", "editor-title");
  const title = el("h2", "", `Picture for ${person.name}`);
  title.id = "editor-title";
  const image = Object.assign(el("img"), { src: saved.whole, alt: "" });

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
