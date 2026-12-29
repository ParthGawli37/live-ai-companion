// The groups someone has made, and the panel to make or change one.
// A group is a contact like any other, with `members`: the ids of the personalities in it.
import { el, icon } from "./format.js";
import { takeNews } from "./news.js";
import { back, go, sure } from "./panels.js";

const $ = (id) => document.getElementById(id);
const MOST = 20; // the same limit as in groups.py

export const groups = load();
takeNews("groups", groups, load);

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
let naming = false; // a new group asks who is in it first, then for a name

const picked = () => [...$("group-members").querySelectorAll(":checked")].map((box) => box.value);

function check() {
  const count = picked().length;
  const boxes = [...$("group-members").querySelectorAll("input")];
  for (const box of boxes) box.disabled = !box.checked && count >= MOST;
  $("group-save").disabled = count < 2;
  $("group-hint").textContent = count < 2 ? "Pick at least two." : `${count} of up to ${MOST} picked.`;
  $("group-picked").replaceChildren(
    ...boxes.filter((box) => box.checked).map((box) => {
      const row = box.closest("label");
      const chip = el("button");
      chip.type = "button";
      chip.ariaLabel = `Remove ${row.dataset.name}`;
      chip.append(row.querySelector(".avatar").cloneNode(true), row.dataset.name, icon("close"));
      chip.addEventListener("click", () => {
        box.checked = false;
        check();
        $("group-search").focus();
      });
      return chip;
    }),
  );
}

function search() {
  const wanted = $("group-search").value.trim().toLowerCase();
  for (const row of $("group-members").children) row.hidden = !row.dataset.known.includes(wanted);
}

function step(toNaming) {
  naming = toNaming;
  $("group-naming").hidden = !naming && !editing;
  $("group-picking").hidden = naming;
  $("group-title").textContent = editing ? "Edit group" : naming ? "New group" : "Add group members";
  $("group-save").textContent = editing ? "Save" : naming ? "Create group" : "Next";
  if (naming) $("group-name").focus();
}

// `on` has draw(node, person) and saved(group).
export function editGroup(group, people, on) {
  editing = group;
  handlers = on;
  $("group-name").value = group?.name ?? "";
  $("group-search").value = "";
  $("group-members").replaceChildren(
    ...people.map((p) => {
      const row = el("label");
      row.dataset.name = p.name;
      row.dataset.known = `${p.name} ${p.inspired_by ?? ""} ${p.character_from ?? ""}`.toLowerCase();
      const box = el("input");
      Object.assign(box, { type: "checkbox", value: p.id });
      box.checked = Boolean(group?.members.includes(p.id));
      const face = el("span", "avatar");
      face.setAttribute("aria-hidden", "true");
      on.draw(face, p);
      row.append(box, face, el("span", "", p.name));
      return row;
    }),
  );
  go("group");
  step(false);
  check();
}

$("group-members").addEventListener("change", check);
$("group-search").addEventListener("input", search);
$("group-search").addEventListener("keydown", (event) => {
  // Enter would send the form while someone is still picking.
  if (event.key === "Enter") event.preventDefault();
});
// Back from the name goes to the members first.
$("group").querySelector("[data-back]").addEventListener("click", (event) => {
  if (!naming) return;
  event.stopPropagation();
  step(false);
});

$("group-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const members = picked();
  if (members.length < 2) return;
  if (!editing && !naming) return step(true);
  // Members who were deleted stay on the list, so they are in the group again if they come back.
  const listed = [...$("group-members").querySelectorAll("input")].map((box) => box.value);
  members.push(...(editing?.members ?? []).filter((id) => !listed.includes(id)));
  members.splice(MOST);
  const names = [...$("group-members").querySelectorAll("label:has(:checked)")].map((row) => row.dataset.name);
  const name = $("group-name").value.trim() || names.join(", ").slice(0, 60);
  const group = editing ?? { id: `group-${crypto.randomUUID()}`, made: Date.now() };
  Object.assign(group, { name, members });
  if (!editing) groups.push(group);
  save();
  back();
  handlers.saved(group);
});

export async function deleteGroup(group, removed) {
  if (!(await sure(`Delete ${group.name}?`, "The group and its chat are deleted. This cannot be undone.", "Delete group"))) return;
  groups.splice(groups.indexOf(group), 1);
  save();
  removed(group);
}
