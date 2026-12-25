// The window to add a person, change one you added, or delete anyone.
import { el } from "./format.js";

const $ = (id) => document.getElementById(id);
const dialog = $("person");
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

// `on` has draw(node, person), saved(id) and removed(person). Leave `person` out to add someone.
export async function editPerson(person, on) {
  editing = person;
  handlers = on;
  picture = null;
  form.reset();
  $("person-hint").textContent = "";
  $("person-delete").hidden = !person;
  $("person-delete").textContent = `Delete ${person?.name}`;
  $("person-fields").hidden = Boolean(person && !person.own);
  $("person-save").hidden = $("person-fields").hidden;
  $("person-save").textContent = person ? "Save" : "Add";
  $("person-title").textContent = !person ? "New person" : person.name;
  $("person-about").textContent =
    person && !person.own ? `${person.summary}. ${person.name} came with the app, so there is nothing to change here.` : "";
  if (person?.own) {
    try {
      const saved = await ask("GET", path(person.id));
      for (const name of ["name", "summary", "inspired_by", "character_from", "speech", "accent", "texting"]) {
        field[name].value = saved[name] ?? "";
      }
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
  dialog.showModal();
}

// Cuts the middle square out of a picture and makes it small enough to keep.
async function shrink(file) {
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

field.file.addEventListener("change", async () => {
  const [file] = field.file.files;
  if (!file) return;
  try {
    picture = await shrink(file);
    $("person-hint").textContent = "";
  } catch {
    $("person-hint").textContent = "That picture could not be opened. Try a JPG or PNG.";
  }
  field.file.value = "";
  drawPicture();
});
$("person-no-picture").addEventListener("click", () => {
  picture = "";
  drawPicture();
});
field.based_on.addEventListener("change", drawBasis);
field.name.addEventListener("input", drawPicture);
$("person-cancel").addEventListener("click", () => dialog.close());

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if ($("person-fields").hidden) return;
  const text = (name) => field[name].value.trim();
  const draft = { voice: field.sex.value && `${text("sound")} ${field.sex.value}`.trim() };
  for (const name of ["name", "based_on", "inspired_by", "character_from", "summary", "speech", "accent", "texting"]) {
    draft[name] = text(name);
  }
  draft.thinking = text("thinking").split("\n").filter((line) => line.trim());
  if (picture !== null) draft.picture = picture.split(",")[1] ?? "";
  $("person-save").disabled = true;
  try {
    const id = editing ? (await ask("PUT", path(editing.id), draft), editing.id) : (await ask("POST", "", draft)).id;
    dialog.close();
    await handlers.saved(id);
  } catch (error) {
    $("person-hint").textContent = error.message;
  } finally {
    $("person-save").disabled = false;
  }
});

$("person-delete").addEventListener("click", async () => {
  const button = $("person-delete");
  if (button.classList.toggle("sure")) {
    button.textContent = "Click again to delete";
    $("person-hint").textContent = "You can bring them and your chat back in Settings.";
    return;
  }
  try {
    await ask("DELETE", path(editing.id));
    dialog.close();
    await handlers.removed(editing);
  } catch (error) {
    button.textContent = `Delete ${editing.name}`;
    $("person-hint").textContent = error.message;
  }
});
dialog.addEventListener("close", () => $("person-delete").classList.remove("sure"));

// The list in Settings. `on` has draw, back(person) and erased(person).
export function drawDeleted(people, on) {
  $("deleted").hidden = !people.length;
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
            await run(button);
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
          act("Delete forever", async (button) => {
            if (button.classList.toggle("sure")) {
              button.textContent = "Sure? This also deletes your chat";
              return;
            }
            await ask("DELETE", `${path(person.id)}/forever`);
            await on.erased(person);
          }),
        );
      }
      return row;
    }),
  );
  $("deleted-hint").textContent = "";
}
