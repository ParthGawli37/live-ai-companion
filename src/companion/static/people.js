// The panel to add a person or change one you added, and deleting and bringing back anyone.
import { el } from "./format.js";
import { back, go, sure, toast } from "./panels.js";
import { pickPicture } from "./picture.js";

const $ = (id) => document.getElementById(id);
const form = $("person-form");
const field = form.elements;
const SIDE = 400; // pictures are saved as squares of this many pixels

let editing = null;
let handlers = {};
let picture = null; // a new picture as a data address, "" to remove the present one, null for no change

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
  const where = field[problem?.loc?.at(-1)]?.labels?.[0]?.firstChild.textContent.trim();
  throw new Error(where ? `"${where}" cannot be saved like this. Shorten or change it.` : "That could not be saved.");
}

const path = (id) => `/${encodeURIComponent(id)}`;

function drawPicture() {
  const shown = picture ?? editing?.picture ?? "";
  handlers.draw($("person-picture"), { id: editing?.id ?? "new", name: field.name.value.trim() || "?", picture: shown });
  $("person-no-picture").hidden = !shown;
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
  picture = null;
  form.reset();
  $("person-hint").textContent = "";
  $("person-save").textContent = person ? "Save" : "Add contact";
  $("person-title").textContent = person ? "Edit contact" : "New contact";
  if (person) {
    try {
      const saved = await ask("GET", path(person.id));
      for (const name of ["name", "summary", "inspired_by", "character_from", "speech", "accent", "texting"]) {
        field[name].value = saved[name] ?? "";
      }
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

// `chosen` is the new picture as a data address. Empty goes back to the one they came with.
export const changePicture = (person, chosen) =>
  ask("PUT", `${path(person.id)}/picture`, { picture: chosen.split(",")[1] ?? "" });

$("person-choose").addEventListener("click", async () => {
  const chosen = await pickPicture(field.name.value.trim() || "your contact");
  if (!chosen) return;
  picture = chosen;
  drawPicture();
});
$("person-no-picture").addEventListener("click", () => {
  picture = "";
  drawPicture();
});
field.based_on.addEventListener("change", drawBasis);
field.name.addEventListener("input", drawPicture);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = (name) => field[name].value.trim();
  const draft = { voice: field.sex.value && `${text("sound")} ${field.sex.value}`.trim() };
  for (const name of ["name", "based_on", "inspired_by", "character_from", "summary", "speech", "accent", "texting", "posts"]) {
    draft[name] = text(name);
  }
  draft.thinking = text("thinking").split("\n").filter((line) => line.trim());
  if (picture !== null) draft.picture = picture.split(",")[1] ?? "";
  $("person-save").disabled = true;
  try {
    const id = editing ? (await ask("PUT", path(editing.id), draft), editing.id) : (await ask("POST", "", draft)).id;
    back();
    await handlers.saved(id);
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
      if (person.own) {
        row.append(
          act("Delete forever", async () => {
            const text = "This also deletes your chat with them, what they remember and your rewards from them. It cannot be undone.";
            if (!(await sure(`Delete ${person.name} forever?`, text, "Delete forever"))) return;
            await ask("DELETE", `${path(person.id)}/forever`);
            await on.erased(person);
          }),
        );
      }
      return row;
    }),
  );
  $("deleted-hint").textContent = people.length ? "" : "Nobody is deleted.";
}
