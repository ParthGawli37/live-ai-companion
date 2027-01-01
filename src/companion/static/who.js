// The list to choose from when a name belongs to several people or characters.
import { el } from "./format.js";
import { sourceOf, whoIs } from "./lookup.js";

const button = (kind, text, act) => {
  const node = el("button", kind, text);
  node.type = "button";
  if (act) node.addEventListener("click", act);
  return node;
};

// Gives the one that was chosen, as lookup.js has them, with `source` for a character. It is null when
// the window is closed. With a film or show, the chosen one can also be only { kind, name, source }.
export function chooseWho(name, work = "") {
  const dialog = el("dialog");
  dialog.id = "who-is-it";
  dialog.setAttribute("aria-labelledby", "who-title");
  const title = el("h2", "", "Who do you mean?");
  title.id = "who-title";
  Object.assign(title, { tabIndex: -1, autofocus: true }); // not the box, or the keyboard of a phone covers the list
  const form = el("form");
  const box = (text, value, placeholder) => {
    const input = Object.assign(el("input"), { type: "text", value, placeholder, maxLength: 100, autocomplete: "off" });
    const label = el("label", "", text);
    label.append(input);
    form.append(label);
    return input;
  };
  const named = box("Name", name, "");
  const from = box("Film, show or what they do", work, "Not needed. Narrows the list");
  form.append(Object.assign(button("plain", "Search again"), { type: "submit" }));
  const hint = el("p", "hint");
  hint.setAttribute("role", "status");
  const list = el("div", "people");
  const unlisted = button("plain", "");
  const buttons = el("div", "buttons");
  buttons.append(unlisted, button("plain", "Cancel", () => dialog.close()));
  dialog.append(title, form, hint, list, buttons);

  let chosen = null;
  const choose = (one) => {
    chosen = one;
    dialog.close();
  };
  function row(one) {
    const real = one.kind === "person";
    const source = real ? "" : sourceOf(one, from.value.trim());
    const node = button("who", "", () => choose({ ...one, source }));
    const face = el("span", "avatar", one.name[0]);
    face.setAttribute("aria-hidden", "true");
    if (one.picture) {
      const image = Object.assign(el("img"), { src: one.picture, alt: "", loading: "lazy" });
      image.addEventListener("error", () => image.replaceWith(one.name[0]));
      face.replaceChildren(image);
    }
    const words = el("span", "words");
    const line = el("span", "line");
    line.append(el("strong", "", one.name), el("span", real ? "tag real" : "tag", real ? "Real" : "Fictional"));
    words.append(line);
    if (source) words.append(el("span", "from", source));
    if (one.about) words.append(el("small", "", one.about));
    node.append(face, words);
    return node;
  }

  let turn = 0;
  async function search() {
    const mine = (turn += 1);
    const [who, where] = [named.value.trim(), from.value.trim()];
    unlisted.hidden = true;
    list.replaceChildren();
    if (!who) return void (hint.textContent = "Type a name first.");
    hint.textContent = "Looking them up…";
    let found = [];
    let problem = "";
    try {
      found = await whoIs(who, where);
    } catch (error) {
      problem = error.message;
    }
    if (mine !== turn) return;
    list.replaceChildren(...found.map(row));
    if (problem) hint.textContent = problem;
    else if (found.length) hint.textContent = "Tap the right one. Not here? Add the film or show above and search again.";
    else hint.textContent = "Nobody with that name was found. Check the spelling, or add the film or show.";
    // A character without a page is often still known to the AI. Someone real is not guessed at.
    unlisted.hidden = !where;
    unlisted.textContent = `Use "${who}" from ${where} anyway`;
    unlisted.onclick = () => choose({ kind: "character", name: who, source: where, about: "", notes: [] });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    search();
  });

  document.body.append(dialog);
  dialog.showModal();
  search();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      turn += 1;
      dialog.remove();
      resolve(chosen);
    }, { once: true });
  });
}
