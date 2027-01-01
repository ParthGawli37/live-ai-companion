// The panel to add a person or change one you added, and deleting and bringing back anyone.
import { el } from "./format.js";
import { back, go, sure, toast } from "./panels.js";
import { keepPictures } from "./library.js";
import { photoFile, photosOf, readAbout } from "./lookup.js";
import { cut, photoButtons, pickPicture } from "./picture.js";
import { chooseWho } from "./who.js";

const $ = (id) => document.getElementById(id);
const form = $("person-form");
const field = form.elements;
const PLACES = ["notices", "reasons", "plans", "decides", "debates", "wants", "misses"]; // as in mind.py
const SIDE = 400; // pictures are saved as squares of this many pixels
const TEXTS = ["summary", "speech", "accent", "texting", "sound"]; // what is filled in, besides the lists

let editing = null;
let handlers = {};
let picture = null; // a new picture as a data address, "" to remove the present one, null for no change
let credit = null; // whose photo that is, when it was found here
let chosen = []; // pictures ticked or uploaded for them: { file (a promise), face, credit, node }
let who = null; // whom the boxes were filled in for, for finding photos
let filling = 0; // changes when what is still being looked up no longer matters
let filled = ""; // what was filled in, to tell it from what the person wrote

// Sends a change to the app and turns a refusal into a readable message.
export async function ask(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/personalities${path}`, {
      method,
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("The app is not running. Start it again.");
  }
  if (response.ok) return response.status === 204 ? null : response.json();
  const { detail } = await response.json().catch(() => ({}));
  if (typeof detail === "string") throw new Error(detail);
  const [problem] = detail ?? [];
  if (problem?.type === "value_error") throw new Error(problem.msg.replace("Value error, ", ""));
  throw new Error(why(problem, response.status));
}

// Names the box that is wrong, and how. The place of a problem can end in the number of a line.
function why(problem, status) {
  const name = problem?.loc?.findLast((step) => typeof step === "string");
  const where = field[name === "voice" ? "sound" : name]?.labels?.[0]?.firstChild.textContent.trim();
  if (!where) return `That could not be saved, because of a fault in the app (${status}). Nothing you wrote is lost. Try again.`;
  const most = problem.ctx?.max_length;
  if (problem.type === "string_too_long") return `"${where}" is too long. It can have ${most} letters.`;
  return `"${where}" cannot be saved like this. Shorten or change it.`;
}

// Under every box: how many letters it has, and how many it can have.
const counts = new Map();
for (const box of form.querySelectorAll("[maxlength]")) {
  const count = el("small", "count");
  count.id = `person-count-${box.name}`;
  count.setAttribute("aria-hidden", "true"); // the label around it would read it out as part of the name
  box.setAttribute("aria-describedby", count.id);
  box.after(count);
  box.addEventListener("input", () => showCount(box));
  counts.set(box, count);
}

function showCount(box) {
  const { maxLength: most, value } = box;
  const letters = `${value.length.toLocaleString("en")} of ${most.toLocaleString("en")} letters`;
  // Six letters a word, with its space.
  const words = `${value.split(/\s+/).filter(Boolean).length} of about ${Math.round(most / 600) * 100} words`;
  counts.get(box).textContent = most < 1000 ? letters : `${words}, ${letters}`;
  counts.get(box).classList.toggle("full", value.length >= most);
}
const showCounts = () => [...counts.keys()].forEach(showCount);

const path = (id) => `/${encodeURIComponent(id)}`;

function drawPicture() {
  const shown = picture ?? editing?.picture ?? "";
  handlers.draw($("person-picture"), { id: editing?.id ?? "new", name: field.name.value.trim() || "?", picture: shown });
  $("person-no-picture").hidden = !shown;
  $("person-choose").textContent = worn() ? "Frame the face" : shown ? "Change picture" : "Choose a picture";
}

function drawBasis() {
  const basis = field.based_on.value;
  $("person-real").hidden = basis === "nobody";
  $("person-source").hidden = basis !== "character";
  field.inspired_by.required = basis !== "nobody";
  field.character_from.required = basis === "character";
  $("person-real").firstChild.textContent = basis === "character" ? "Character's full name" : "Their full name";
}

// `on` has draw(node, person) and saved(id). Leave `person` out to add someone.
export async function editPerson(person, on) {
  editing = person;
  handlers = on;
  picture = credit = who = null;
  filling += 1;
  filled = "";
  clearPictures();
  busy(false);
  form.reset();
  $("person-hint").textContent = $("person-found").textContent = "";
  $("person-save").textContent = person ? "Save" : "Add contact";
  $("person-title").textContent = person ? "Edit contact" : "New contact";
  if (person) {
    try {
      const saved = await ask("GET", path(person.id));
      for (const name of ["name", "summary", "inspired_by", "character_from", "speech", "accent", "texting"]) {
        field[name].value = saved[name] ?? "";
      }
      for (const place of PLACES) field[place].value = saved.mind?.[place] ?? "";
      field.posts.value = saved.posts ?? "sometimes";
      field.thinking.value = (saved.thinking ?? []).join("\n");
      field.based_on.value = saved.character_from ? "character" : saved.inspired_by ? "person" : "nobody";
      const [, sound, sex] = (saved.voice ?? "").match(/^(.*?)\s*\b(male|female)$/i) ?? [, saved.voice ?? "", ""];
      field.sound.value = sound;
      field.sex.value = sex.toLowerCase();
    } catch (error) {
      $("person-hint").textContent = error.message;
    }
  }
  drawBasis();
  drawPicture();
  showCounts();
  go("person");
}

// Cuts the middle square out of a picture and makes it small enough to keep.
export async function shrink(file) {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = Object.assign(el("canvas"), { width: SIDE, height: SIDE });
  const paint = canvas.getContext("2d");
  paint.fillStyle = "#fff";
  paint.fillRect(0, 0, SIDE, SIDE);
  // Faces are usually nearer the top, so a tall picture loses more at the bottom.
  paint.drawImage(image, (image.width - side) / 2, (image.height - side) / 4, side, side, 0, 0, SIDE, SIDE);
  return canvas.toDataURL("image/jpeg", 0.88);
}

export const originalPicture = (person) => ask("DELETE", `${path(person.id)}/picture`);

// ---- Their pictures ----

// Found photos and the person's own are next to each other. Every ticked one is kept, and the first is
// the profile picture, unless another is chosen for that.
const tray = $("person-pictures").querySelector(".photos");

// The ticked picture that is on the profile.
const worn = () => chosen.find((one) => picture && one.face === picture);

function clearPictures() {
  chosen = [];
  tray.querySelectorAll("button").forEach((node) => node.remove());
  $("person-pictures-hint").textContent = "";
}

function tick(one, on) {
  one.node.setAttribute("aria-pressed", on);
  chosen = chosen.filter((other) => other !== one);
  if (on) chosen.push(one);
  const count = chosen.length;
  $("person-pictures-hint").textContent = count > 1 ? `${count} pictures chosen. They take turns as the profile picture.` : "";
}

// Puts one on the profile. Its face is its middle until it is framed by hand.
async function wear(one) {
  const mine = filling;
  one.face ??= (await cut(await one.file)).face;
  if (mine !== filling || !chosen.includes(one)) return;
  picture = one.face;
  credit = one.credit ?? null;
  drawPicture();
}

async function toggle(one) {
  const on = !chosen.includes(one);
  const shown = worn() === one;
  tick(one, on);
  try {
    if (on) {
      one.file ??= photoFile(one.photo);
      await one.file;
      if (!picture && !editing?.picture) await wear(one);
    } else if (shown) {
      picture = credit = null;
      if (chosen[0]) await wear(chosen[0]);
      else drawPicture();
    }
  } catch (error) {
    one.file = null;
    tick(one, false);
    $("person-pictures-hint").textContent = error.message;
  }
}

function showPhotos(list) {
  for (const node of tray.querySelectorAll("button.found:not([aria-pressed=true])")) node.remove();
  const nodes = photoButtons(list, (photo, node) => toggle(node.one));
  for (const [i, node] of nodes.entries()) {
    node.className = "found";
    node.setAttribute("aria-pressed", false);
    node.one = { node, photo: list[i], credit: list[i].credit };
  }
  tray.append(...nodes);
  return nodes;
}

// Puts a picture of the person's own next to the upload button.
function addOwn(one, address, name) {
  const node = el("button", "mine");
  node.type = "button";
  const image = Object.assign(el("img"), { src: address, alt: name });
  one.node = node;
  image.addEventListener("error", () => {
    if (chosen.includes(one)) toggle(one);
    node.remove();
    $("person-pictures-hint").textContent = "One picture could not be opened. Try JPG or PNG.";
  });
  node.append(image);
  node.addEventListener("click", () => toggle(one));
  tray.querySelector(".own").after(node);
}

$("person-own").addEventListener("change", async ({ target }) => {
  const files = [...target.files];
  target.value = "";
  for (const file of files) {
    const one = { file: Promise.resolve(file) };
    addOwn(one, URL.createObjectURL(file), file.name);
    await toggle(one);
  }
});

$("person-choose").addEventListener("click", async () => {
  const name = field.name.value.trim();
  // The picture that is there is framed. Without one, it is chosen first.
  const there = worn();
  const basis = field.based_on.value;
  const source = basis === "character" ? field.character_from.value.trim() : "";
  const them = { kind: basis, name: field.inspired_by.value.trim() || name, source, about: field.summary.value.trim() };
  const same = who?.name === them.name && who.kind === them.kind;
  const [framed] = await pickPicture(name || "your contact", {
    files: there ? [await there.file] : [],
    who: them.name ? { ...(same ? who : them), route: handlers.route?.() } : null,
  });
  if (!framed) return;
  if (there) {
    there.face = framed.face;
  } else {
    const one = { file: framed.picture, face: framed.face, credit: framed.credit };
    addOwn(one, framed.face, "Your picture");
    tick(one, true);
    credit = framed.credit ?? null;
  }
  picture = framed.face;
  drawPicture();
});
$("person-no-picture").addEventListener("click", () => {
  const there = worn();
  if (there) tick(there, false);
  picture = "";
  credit = null;
  drawPicture();
});
field.based_on.addEventListener("change", drawBasis);
field.name.addEventListener("input", drawPicture);

// ---- Filling in the boxes ----

// What is in the boxes that get filled, to see whether the person wrote there.
const written = () => JSON.stringify([...TEXTS, "thinking", ...PLACES].map((name) => field[name].value.trim()));
const EMPTY = written();

const named = (text, most) => text.replace(/[:\[\]\s]+/g, " ").trim().slice(0, most).trim();

async function draftOf(one) {
  const body = {
    name: one.name.slice(0, 300),
    kind: one.kind,
    source: (one.source ?? "").slice(0, 300),
    about: (one.about ?? "").slice(0, 300),
    notes: one.notes.map(({ title, text }) => ({ title: title.slice(0, 300), text })),
    route: handlers.route?.() ?? null,
  };
  return ask("POST", "/research", body);
}

function fill(draft, one) {
  for (const name of TEXTS) field[name].value = draft[name].slice(0, field[name].maxLength);
  field.thinking.value = draft.thinking.join("\n").slice(0, field.thinking.maxLength);
  for (const place of PLACES) field[place].value = draft.mind[place] ?? "";
  field.posts.value = draft.posts;
  field.sex.value = one.sex || draft.voice;
  filled = written();
  showCounts();
}

function sayWhere(one, problem) {
  const hint = $("person-found");
  const from = one.notes.map(({ title, url }) => {
    const link = Object.assign(el("a", "", title.split(",")[0]), { href: url, target: "_blank", rel: "noreferrer" });
    return link;
  });
  hint.replaceChildren(from.length ? "Filled in from " : "No page about them was found, so this is only what the AI knows. ");
  from.forEach((link, i) => hint.append(...(i ? [" and ", link] : [link])));
  hint.append(`${from.length ? ". " : ""}An AI wrote it, so read it through and change what you like.${problem ? ` ${problem}` : ""}`);
}

function busy(on) {
  const button = $("person-research");
  button.disabled = $("person-save").disabled = on;
  button.textContent = on ? "Filling in…" : "Fill in for me";
}

$("person-research").addEventListener("click", async () => {
  const name = field.name.value.trim();
  const work = field.based_on.value === "character" ? field.character_from.value.trim() : "";
  const hint = $("person-found");
  if (!name) {
    hint.textContent = "";
    field.name.reportValidity();
    return;
  }
  const picked = await chooseWho(name, work);
  if (!picked) return;
  const now = written();
  if (now !== EMPTY && now !== filled && !(await sure("Replace what is in the boxes?", `What is there now about how they talk and think is replaced by what is found about ${picked.name}.`, "Replace"))) return;

  const mine = (filling += 1);
  busy(true);
  hint.textContent = `Reading about ${picked.name}…`;
  try {
    const one = picked.id ? await readAbout(picked) : picked;
    if (mine !== filling) return;
    who = one;
    // Photos of whoever was looked up before are not of this one.
    for (const old of chosen.filter(({ photo }) => photo)) {
      if (worn() === old) picture = credit = null;
      tick(old, false);
    }
    field.name.value = named(one.name, field.name.maxLength);
    field.based_on.value = one.kind;
    field.inspired_by.value = one.name.slice(0, field.inspired_by.maxLength);
    field.character_from.value = one.kind === "character" ? one.source.slice(0, field.character_from.maxLength) : "";
    drawBasis();
    drawPicture();
    showCounts();
    const photos = one.id ? addPhotos(one, mine) : Promise.resolve();
    const draft = await draftOf(one);
    if (mine !== filling) return;
    fill(draft, one);
    await photos;
    if (mine !== filling) return;
    sayWhere(one, one.kind === "character" && !one.source ? "Write which film, show or book they are from." : "");
  } catch (error) {
    if (mine === filling) hint.textContent = error.message;
  } finally {
    if (mine === filling) busy(false);
  }
});

// Shows the photos there are. The first one of someone real goes on the profile, if nothing is there.
// For a character it is left to the person, because those photos are often of something else.
async function addPhotos(one, mine) {
  const say = (text) => ($("person-pictures-hint").textContent = text);
  let list = [];
  try {
    list = await photosOf(one);
  } catch {
    // The same as none.
  }
  if (mine !== filling) return;
  const nodes = showPhotos(list);
  if (!nodes.length) return void say("No free photos were found. Upload your own, or press Choose a picture to draw or paste one.");
  if (one.kind === "person" && !picture && !editing?.picture) await toggle(nodes[0].one);
  if (chosen.length < 2) say("Tap the ones you want to keep, and upload your own next to them.");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = (name) => field[name].value.trim();
  const draft = { voice: [text("sound"), field.sex.value].filter(Boolean).join(" ") };
  for (const name of ["name", "based_on", "inspired_by", "character_from", "summary", "speech", "accent", "texting", "posts"]) {
    draft[name] = text(name);
  }
  draft.thinking = text("thinking").split("\n").filter((line) => line.trim());
  draft.mind = Object.fromEntries(PLACES.map((place) => [place, text(place)]));
  if (picture !== null) draft.picture = picture.split(",")[1] ?? "";
  if (picture && credit) draft.picture_credit = credit;
  const kept = chosen;
  $("person-save").disabled = true;
  try {
    const id = editing ? (await ask("PUT", path(editing.id), draft), editing.id) : (await ask("POST", "", draft)).id;
    back();
    await handlers.saved(id);
    // Only one is simply the profile picture. More go into their pictures, where they take turns.
    if (kept.length > 1 || (kept.length && kept[0].face !== picture)) {
      const files = await Promise.all(kept.map(async (one) => ({ file: await one.file, face: one.face, credit: one.credit, show: Boolean(picture) && one.face === picture })));
      await keepPictures({ id }, files);
    }
  } catch (error) {
    $("person-hint").textContent = error.message;
  } finally {
    $("person-save").disabled = false;
  }
});

export async function deletePerson(person, removed) {
  const text = "You can bring them and your chat back in Settings, under Privacy.";
  if (!(await sure(`Delete ${person.name}?`, text, "Delete contact"))) return;
  try {
    await ask("DELETE", path(person.id));
    await removed(person);
  } catch (error) {
    toast(error.message);
  }
}

// The list in Settings. `on` has draw, back(person) and erased(person).
export function drawDeleted(people, on) {
  $("deleted-count").textContent = people.length || "None";
  $("deleted").querySelector("ul").replaceChildren(
    ...people.map((person) => {
      const row = el("li");
      const face = el("span", "avatar");
      face.setAttribute("aria-hidden", "true");
      on.draw(face, person);
      const act = (label, run) => {
        const button = el("button", "", label);
        button.type = "button";
        button.addEventListener("click", async () => {
          try {
            await run();
          } catch (error) {
            $("deleted-hint").textContent = error.message;
          }
        });
        return button;
      };
      row.append(face, el("span", "who", person.name));
      row.append(
        act("Bring back", async () => {
          await ask("PUT", `${path(person.id)}/back`);
          await on.back(person);
        }),
      );
      row.append(
        act("Delete forever", async () => {
          const text = "This permanently removes the contact, its saved voice choice, profile picture, chat history, relationship and rewards. Built-in contacts will stay deleted after app updates. This cannot be undone.";
          if (!(await sure(`Delete ${person.name} forever?`, text, "Delete forever"))) return;
          await ask("DELETE", `${path(person.id)}/forever`);
          await on.erased(person);
        }),
      );
      return row;
    }),
  );
  $("deleted-hint").textContent = people.length ? "" : "Nobody is deleted.";
}
