// The groups someone has made, and the window to make or change one.
// A group is a contact like any other, with `members`: the ids of the personalities in it.
import { el } from "./format.js";

const $ = (id) => document.getElementById(id);
const dialog = $("group");
const MOST = 6; // the same limit as in server.py

export const groups = load();

function load() {
  try {
    return JSON.parse(localStorage.getItem("groups")) ?? [];
  } catch {
    return [];
  }
}

const save = () => localStorage.setItem("groups", JSON.stringify(groups));

let editing = null;
let handlers = {};

const picked = () => [...$("group-members").querySelectorAll(":checked")].map((box) => box.value);

function check() {
  const count = picked().length;
  for (const box of $("group-members").querySelectorAll("input")) {
    box.disabled = !box.checked && count >= MOST;
  }
  $("group-save").disabled = count < 2;
  $("group-hint").textContent = count < 2 ? "Pick at least two." : `${count} of up to ${MOST} picked.`;
}

// `on` has draw(node, person), saved(group) and removed(group).
export function editGroup(group, people, on) {
  editing = group;
  handlers = on;
  $("group-title").textContent = group ? "Edit group" : "New group";
  $("group-save").textContent = group ? "Save" : "Create group";
  $("group-name").value = group?.name ?? "";
  $("group-delete").hidden = !group;
  $("group-delete").textContent = "Delete group";
  $("group-members").replaceChildren(
    ...people.map((p) => {
      const row = el("label");
      const box = el("input");
      Object.assign(box, { type: "checkbox", value: p.id });
      box.checked = Boolean(group?.members.includes(p.id));
      const face = el("span", "avatar");
      face.setAttribute("aria-hidden", "true");
      on.draw(face, p);
      row.append(face, el("span", "", p.name), box);
      return row;
    }),
  );
  check();
  dialog.showModal();
}

$("group-members").addEventListener("change", check);
$("group-cancel").addEventListener("click", () => dialog.close());

$("group-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const members = picked();
  if (members.length < 2) return;
  // Members who were deleted stay on the list, so they are in the group again if they come back.
  const listed = [...$("group-members").querySelectorAll("input")].map((box) => box.value);
  members.push(...(editing?.members ?? []).filter((id) => !listed.includes(id)));
  members.splice(MOST);
  const names = [...$("group-members").querySelectorAll("label:has(:checked)")].map((row) => row.innerText.trim());
  const name = $("group-name").value.trim() || names.join(", ").slice(0, 60);
  const group = editing ?? { id: `group-${crypto.randomUUID()}`, made: Date.now() };
  Object.assign(group, { name, members });
  if (!editing) groups.push(group);
  save();
  dialog.close();
  handlers.saved(group);
});

// Asks for a second click, because the group's chat goes too.
$("group-delete").addEventListener("click", () => {
  const button = $("group-delete");
  if (!button.classList.toggle("sure")) {
    groups.splice(groups.indexOf(editing), 1);
    save();
    dialog.close();
    handlers.removed(editing);
    return;
  }
  button.textContent = "Click again to delete the group and its chat";
});
dialog.addEventListener("close", () => $("group-delete").classList.remove("sure"));
