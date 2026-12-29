// What you can do with one message: reply, react, forward, star, pin, edit and delete.
//
// These add to a saved message, when they apply:
//   quote: { by, text, at }    the message it answers. Without `by` that one was yours.
//   yours: { emoji, at }       your reaction
//   reactions: [{ by, emoji }] theirs, one for each person
//   reaction                   theirs from before 29 December 2026, only the emoji. Nobody knows who gave
//                              them, except in a chat with one person.
//   forwarded, starred, edited, deleted: true
//   pin: when the pin ends
import { el, icon } from "./format.js";
import { preview } from "./voice.js";

const HOUR = 3_600_000;
export const PIN_FOR = [["24 hours", 24 * HOUR], ["7 days", 7 * 24 * HOUR], ["30 days", 30 * 24 * HOUR]];
const MOST_PINS = 3;
const MOST_CHATS = 5; // each one answers, and every answer is a request
const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

// ---- What the model reads ----

const short = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

// The messages of a chat for the model. `id` is the contact, `name` turns an id into a name and
// `words` gives the text of one message. Notes in brackets say what the page shows around a message.
export function toHistory(log, { id, name, words }) {
  const whose = (by) => (!by ? "my own message" : by === id ? "your message" : `${name(by)}'s message`);
  const reactions = log
    .filter((m) => m.yours && m.role === "assistant")
    .map((m) => ({ at: m.yours.at, note: `(I reacted ${m.yours.emoji} to ${whose(m.by ?? id)} "${short(preview(m), 80)}")` }))
    .sort((a, b) => a.at - b.at);
  // A reaction is told with the first thing you wrote after it.
  const before = (at) => reactions.splice(0, reactions.findLastIndex((r) => r.at <= at) + 1).slice(-5).map((r) => r.note);
  const history = log.map((m) => {
    if (m.role === "assistant") {
      const heading = m.by ? `${name(m.by)}${m.to ? ` > ${m.to === "you" ? "You" : name(m.to)}` : ""}: ` : "";
      return { role: m.role, content: heading + words(m) };
    }
    const notes = [
      ...before(m.at),
      m.status && `(Replying to your status update "${m.status}")`,
      m.quote && `(Replying to ${whose(m.quote.by)} "${m.quote.text}")`,
      m.forwarded && "(Forwarded from another chat, not my own words)",
      m.deleted ? "(I deleted this message)" : words(m),
    ];
    return { role: m.role, content: notes.filter(Boolean).join(" ") };
  });
  const left = before(Infinity);
  if (left.length) history.push({ role: "user", content: left.join(" ") });
  return history;
}

// ---- Changing messages ----

// A quote of a message, for the one that answers it.
export const quoteOf = (message, id) => ({
  ...(message.role === "assistant" && { by: message.by ?? id }),
  text: short(preview(message), 300),
  at: message.at,
});

// Where the quoted message is, or -1 when it is gone.
export const findQuoted = (log, { by, at }) =>
  at ? log.findIndex((m) => m.at === at && !m.deleted && (by ? m.role === "assistant" && (m.by ?? by) === by : m.role === "user")) : -1;

// The same emoji again takes the reaction back.
export function react(message, emoji, at = Date.now()) {
  if (message.yours?.emoji === emoji) delete message.yours;
  else message.yours = { emoji, at };
}

// Someone else reacts. A new emoji takes the place of the one they gave before.
export function reactAs(message, by, emoji) {
  message.reactions = [...(message.reactions ?? []).filter((r) => r.by !== by), { by, emoji }];
}

// Who reacted with what, you first, as { you, by, emoji }. `person` is the other one in a chat with one
// person. Without `you` and `by` it was not saved who it was.
export function whoReacted({ reaction = "", reactions = [], yours }, person) {
  const older = person && reactions.length ? [] : [...new Intl.Segmenter().segment(reaction)];
  return [
    ...(yours ? [{ you: true, emoji: yours.emoji }] : []),
    ...reactions,
    ...older.map(({ segment }) => (person ? { by: person, emoji: segment } : { emoji: segment })),
  ];
}

// Each emoji with how often it was given, the most given first.
export function countReactions(given) {
  const counts = new Map();
  for (const { emoji } of given) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
  return new Map([...counts].sort((a, b) => b[1] - a[1]));
}

// The pinned messages of a chat, last pinned first. Pins end by themselves.
export const pinned = (log, now = Date.now()) =>
  log.filter((m) => m.pin?.until > now).sort((a, b) => b.pin.at - a.pin.at);

// A fourth pin takes the place of the oldest.
export function pin(log, message, ms, at = Date.now()) {
  message.pin = { at, until: at + ms };
  for (const old of pinned(log, at).slice(MOST_PINS)) delete old.pin;
}

// Leaves only a note that something was here, as the other side would see it.
export function unsend(message) {
  const { role, at } = message;
  for (const key of Object.keys(message)) delete message[key];
  Object.assign(message, { role, at, text: "", deleted: true });
}

// What a forwarded copy keeps. Your own words are not marked as someone else's.
export const copyOf = ({ role, text, voice, file, forwarded }) => ({
  text,
  ...(voice && { voice: { ...voice } }),
  ...(file && { file: { ...file } }),
  ...((role === "assistant" || forwarded) && { forwarded: true }),
});

// Drops the oldest messages of a long chat, except those you starred or pinned.
export function trim(log, most, now = Date.now()) {
  let extra = log.length - most;
  if (extra <= 0) return;
  log.splice(0, log.length, ...log.filter((m) => m.starred || m.pin?.until > now || extra-- <= 0));
}

// ---- On the page ----

// The row of emoji to react with. "+" shows all of them. `pick` gets the emoji.
export function reactionRow(message, all, pick) {
  const row = el("div", "reactions");
  row.role = "group";
  row.ariaLabel = "React";
  const button = (emoji) => {
    const node = el("button", "", emoji);
    node.type = "button";
    node.role = "menuitem";
    node.setAttribute("aria-label", message.yours?.emoji === emoji ? `Take back ${emoji}` : `React ${emoji}`);
    if (message.yours?.emoji === emoji) node.classList.add("chosen");
    node.addEventListener("click", () => pick(emoji));
    return node;
  };
  const more = el("button", "", "+");
  more.type = "button";
  more.role = "menuitem";
  more.ariaLabel = more.title = "More reactions";
  more.addEventListener("click", () => {
    row.classList.add("all");
    row.replaceChildren(...all.map(button));
    row.firstChild.focus();
    row.dispatchEvent(new Event("grown", { bubbles: true }));
  });
  row.append(...QUICK.map(button), more);
  return row;
}

// Asks which chats a message goes to. Resolves to their ids, empty when it was cancelled.
// `contacts` are in the order to show them, and `draw` fills in a picture.
export function askWhere(contacts, draw, known) {
  const dialog = document.getElementById("forward");
  const [search, list, hint, go] = ["search", "list", "hint", "go"].map((part) => document.getElementById(`forward-${part}`));
  const boxes = () => [...list.querySelectorAll("input")];
  const check = () => {
    const chosen = boxes().filter((box) => box.checked);
    for (const box of boxes()) box.disabled = !box.checked && chosen.length >= MOST_CHATS;
    go.disabled = !chosen.length;
    hint.textContent = chosen.length
      ? chosen.map((box) => box.closest("label").dataset.name).join(", ")
      : `Pick up to ${MOST_CHATS} chats`;
  };
  list.replaceChildren(
    ...contacts.map((contact) => {
      const row = el("label");
      const box = el("input");
      Object.assign(box, { type: "checkbox", value: contact.id });
      const picture = el("span", "avatar");
      picture.setAttribute("aria-hidden", "true");
      draw(picture, contact);
      const name = el("span", "", contact.name);
      row.append(box, picture, name);
      row.dataset.name = contact.name;
      row.dataset.known = known(contact);
      return row;
    }),
  );
  search.value = "";
  search.oninput = () => {
    const wanted = search.value.trim().toLowerCase();
    for (const row of list.children) row.hidden = !row.dataset.known.includes(wanted);
  };
  // Enter in the search box would close the dialog before anyone is picked.
  search.onkeydown = (event) => {
    if (event.key === "Enter") event.preventDefault();
  };
  list.onchange = check;
  check();
  dialog.returnValue = "";
  dialog.showModal();
  search.focus();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "yes" ? boxes().filter((box) => box.checked).map((box) => box.value) : []),
      { once: true },
    );
  });
}

// The small marks in front of the time.
export function signs({ starred, pin: held, edited }) {
  const nodes = [];
  const sign = (name, label) => {
    const node = icon(name, "sign");
    node.removeAttribute("aria-hidden");
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", label);
    return node;
  };
  if (held?.until > Date.now()) nodes.push(sign("pin", "Pinned"));
  if (starred) nodes.push(sign("star", "Starred"));
  if (edited) nodes.push("Edited ");
  return nodes;
}
