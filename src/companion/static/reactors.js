// The list of who reacted to a message: a sheet from the bottom on a phone, a small window next to the
// reactions on a larger screen.
import { el, icon } from "./format.js";
import { countReactions } from "./messages.js";
import { me } from "./settings.js";

const $ = (id) => document.getElementById(id);
const SHEET = "(max-width: 44rem)"; // the same width as in reactors.css
const SHOWN = 4; // different emoji under a message
const ALL = "";

let open = null; // { given, draw, name, takeBack } of the message that is shown
let tab = ALL; // the emoji that is picked

// What stands under a message: the different emoji, and how many there are when it is more than one.
export function summary(given) {
  const emoji = [...countReactions(given).keys()].slice(0, SHOWN).join(" ");
  return given.length > 1 ? `${emoji} ${given.length}` : emoji;
}

function person({ you, by, emoji }) {
  const row = el(you ? "button" : "div", "reactor");
  const picture = el("span", "avatar");
  picture.setAttribute("aria-hidden", "true");
  const words = el("span", "who");
  if (you) {
    row.type = "button";
    if (me.picture) {
      const image = el("img");
      image.alt = "";
      image.src = me.picture;
      picture.append(image);
    } else {
      picture.textContent = (me.name || "You")[0];
    }
    words.append(el("strong", "", "You"), el("small", "", matchMedia("(hover: none)").matches ? "Tap to remove" : "Click to remove"));
    row.addEventListener("click", open.takeBack);
  } else if (by) {
    open.draw(picture, by);
    words.append(el("strong", "", open.name(by)));
  } else {
    picture.append(icon("person"));
    words.append(el("strong", "", "Name not saved"), el("small", "", "This is an older reaction"));
  }
  row.append(picture, words, el("span", "given", emoji));
  return row;
}

// Shows the reactions as they are now. Call it after any change; it does nothing while the list is closed.
export function redrawReactors() {
  if (!open) return;
  const given = open.given();
  if (!given.length) return $("reactors").close();
  const counts = countReactions(given);
  if (!counts.has(tab)) tab = ALL;
  $("reactors-title").textContent = given.length === 1 ? "1 reaction" : `${given.length} reactions`;
  const hadFocus = $("reactors-tabs").contains(document.activeElement);
  $("reactors-tabs").replaceChildren(
    ...[[ALL, given.length], ...counts].map(([emoji, count]) => {
      const button = el("button", "", `${emoji || "All"} ${count}`);
      button.type = "button";
      button.setAttribute("aria-pressed", String(emoji === tab));
      button.addEventListener("click", () => {
        tab = emoji;
        redrawReactors();
      });
      return button;
    }),
  );
  if (hadFocus) $("reactors-tabs").querySelector('[aria-pressed="true"]').focus();
  $("reactors-list").replaceChildren(...given.filter(({ emoji }) => !tab || emoji === tab).map(person));
}

// `at` is what was clicked. `about` has given(), which gives the reactions as whoReacted() does, draw(picture,
// id), name(id) and takeBack(), which removes yours.
export function showReactors(at, about) {
  const dialog = $("reactors");
  const box = at.getBoundingClientRect(); // before the chat is drawn again
  open = about;
  tab = ALL;
  dialog.style.translate = "";
  dialog.showModal();
  redrawReactors();
  dialog.style.left = dialog.style.top = "";
  if (matchMedia(SHEET).matches) return;
  const { width, height } = dialog.getBoundingClientRect();
  const below = box.bottom + 6;
  const top = below + height > innerHeight - 8 ? box.top - height - 6 : below;
  dialog.style.left = `${Math.max(8, Math.min(box.left, innerWidth - width - 8))}px`;
  dialog.style.top = `${Math.max(8, top)}px`;
}

const sheet = $("reactors");
sheet.addEventListener("close", () => (open = null));
// Only what is behind the list belongs to the dialog itself.
sheet.addEventListener("click", (event) => {
  if (event.target === sheet) sheet.close();
});

// The sheet follows a finger that pulls it down by its top.
const top = sheet.querySelector("header");
let from = null;
const pulled = (event) => Math.max(0, event.changedTouches[0].clientY - from);
top.addEventListener("touchstart", (event) => {
  from = matchMedia(SHEET).matches ? event.touches[0].clientY : null;
}, { passive: true });
top.addEventListener("touchmove", (event) => {
  if (from !== null) sheet.style.translate = `0 ${pulled(event)}px`;
}, { passive: true });
top.addEventListener("touchend", (event) => {
  if (from !== null && pulled(event) > 70) sheet.close();
  sheet.style.translate = "";
  from = null;
});
top.addEventListener("touchcancel", () => {
  sheet.style.translate = "";
  from = null;
});
