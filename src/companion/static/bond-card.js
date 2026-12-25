// The status window on someone's contact page: level, XP, gauges, counts, the history behind them
// and what they remember about you. It has nothing to do with the status updates in status.js.
import { COLOURS, COLOURS_FROM, LEVELS, PARTS, PLACES, bondOf, forgetNote, isLimited, isReal, ringAt, scoreOf, titleOf, unlockAt, xpOf } from "./bonds.js";
import { el } from "./format.js";
import { iconButton } from "./panels.js";
import { brings, hasWaiting } from "./rewards.js";

const LAST = LEVELS.length - 1;

function meter(label, most) {
  const node = el("div", "meter");
  node.role = "meter";
  node.ariaLabel = label;
  node.ariaValueMin = "0";
  node.ariaValueMax = String(most);
  node.append(el("i"));
  return node;
}

function fill(bar, value, most) {
  bar.ariaValueNow = String(value);
  bar.firstChild.style.width = `${(100 * value) / most}%`;
}

// How much something moved, such as ▲ 0.8. Empty when it hardly did.
function moved(node, by) {
  const shown = Math.abs(by ?? 0).toFixed(1);
  node.className = `moved ${by < 0 ? "down" : "up"}`;
  node.textContent = shown === "0.0" ? "" : `${by < 0 ? "▼" : "▲"} ${shown}`;
  node.ariaLabel = node.textContent && `${by < 0 ? "down" : "up"} ${shown}`;
  return node;
}

function button(label, act) {
  const node = el("button", "plain", label);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
}

// The list of levels, with what each one unlocks.
function levelList(person) {
  const all = el("details", "levels");
  const steps = LEVELS.slice(1).map(([, , what], i) => {
    const item = el("li");
    const [name, unlock] = unlockAt(person, i + 1);
    item.append(el("strong", "", titleOf(person, i + 1)), el("span", "", what), el("span", "unlock", `Brings ${brings(person, i + 1)}. Also: ${name.toLowerCase()}. ${unlock}`));
    return item;
  });
  const list = el("ol");
  list.append(...steps);
  all.append(el("summary", "", "All levels"), list);
  const harder = person.guarded
    ? `${person.name} is guarded: twice as slow to win over, quick to cool off, and lazy replies count against you.`
    : isReal(person) && "From level 6 on, someone real takes twice as long to win over.";
  if (harder) all.append(el("p", "next", harder));
  return [all, steps];
}

function colours(on) {
  const paints = el("fieldset", "paints");
  paints.append(el("legend", "", "Colour of your messages"));
  for (const colour of ["", ...COLOURS]) {
    const radio = el("input");
    Object.assign(radio, { type: "radio", name: "colour", value: colour, checked: on.colour() === colour });
    radio.ariaLabel = radio.title = colour || "standard";
    radio.dataset.colour = colour;
    radio.addEventListener("change", () => on.paint(colour));
    paints.append(radio);
  }
  return paints;
}

// Returns [cards, update]. `update` moves the same bars, so that a change is seen as movement.
// `on` has times(), when you wrote to them, when(at), a time in words, colour() and paint(colour)
// for the colour of your messages, rewards(), how many they have, and holders() and giveUp() for the places at the last level.
export function bondCards(person, on) {
  const card = el("div", "card bond");
  const heading = el("h3", "", "Status window");
  const number = el("p", "number");
  const title = el("strong", "title");
  const badge = el("p", "legendary", "★ Legendary");
  const about = el("p", "next");
  const xp = meter("XP", 1000);
  xp.classList.add("xp");
  const points = el("p", "points");
  const next = el("p", "next");
  const giveUp = button("Give up this place", on.giveUp);
  const rows = PARTS.map(([id, label]) => {
    const row = el("div", "part");
    const [bar, value, by] = [meter(label, 100), el("span", "value"), el("span")];
    row.append(el("span", "", label), bar, value, by);
    return { id, bar, by, value, row };
  });
  const parts = el("div", "parts");
  parts.append(...rows.map((r) => r.row));
  const counts = el("dl", "counts");
  const [all, steps] = levelList(person);
  const places = el("span", "places");
  steps.at(-1).append(places);
  const paints = colours(on);
  card.append(
    heading, number, title, badge, about, xp, points, next, giveUp, parts, counts,
    button("View relationship history", () => openHistory(person, on)), all, paints,
  );
  const memory = el("div", "card memory");

  function update() {
    const bond = bondOf(person.id, on.times());
    const { level } = bond;
    card.dataset.ring = ringAt(person, level);
    number.textContent = `Level ${String(level).padStart(2, "0")}`;
    title.textContent = titleOf(person, level);
    badge.hidden = !(isReal(person) && level === LAST);
    about.textContent = LEVELS[level][2];
    const earned = xpOf(bond, scoreOf(bond));
    fill(xp, earned, 1000);
    points.textContent = `${earned} / 1000 XP`;

    const holders = isLimited(person) ? on.holders() : [];
    const used = `${holders.length} of ${PLACES} places used${holders.length ? `: ${holders.map((p) => p.name).join(", ")}` : ""}`;
    places.textContent = isLimited(person) ? used : "";
    giveUp.hidden = level < LAST || !isLimited(person);
    if (!level) next.textContent = "Say hello to begin";
    else if (level === LAST) next.textContent = "This is the highest level";
    else if (level === LAST - 1 && holders.length >= PLACES) {
      next.textContent = `Level 10 is full. ${used}. Give up one of those places to make room.`;
    } else next.textContent = `Next: ${titleOf(person, level + 1)}, which brings ${brings(person, level + 1)}`;

    for (const { id, bar, by, value } of rows) {
      const now = Math.round(bond.parts[id]);
      value.textContent = now;
      fill(bar, now, 100);
      moved(by, bond.last?.parts[id]);
    }
    counts.replaceChildren(
      ...[["Shared memories", bond.notes.length], ["Conversations", bond.talks], ["Unlocked features", on.rewards()]].map(([label, count]) => {
        const row = el("div");
        row.append(el("dt", "", label), el("dd", "", String(count)));
        return row;
      }),
    );
    paints.hidden = level < COLOURS_FROM;
    steps.forEach((item, i) => item.toggleAttribute("aria-current", i + 1 === level));
    memory.replaceChildren(
      el("h3", "", `What ${person.name} remembers about you`),
      ...(bond.notes.length
        ? bond.notes.toReversed().map((note) => {
            const row = el("div", "remembered");
            row.append(
              el("span", "", note.text),
              iconButton("close", `Forget: ${note.text}`, () => {
                forgetNote(person.id, note);
                update();
              }),
            );
            return row;
          })
        : [el("p", "next", "Nothing yet. Things you tell them about yourself appear here.")]),
      el("p", "small", "Kept in this browser, and sent with your messages to the service that answers."),
    );
  }
  update();
  const rewards = el("div", "card rewards"); // filled by whatever rewards a level brings
  rewards.dataset.person = person.id;
  return [[card, rewards, memory], update];
}

// ---- History ----

function openHistory(person, on) {
  const bond = bondOf(person.id, on.times());
  const box = document.getElementById("history");
  const list = el("ol");
  for (const moment of bond.moments.toReversed()) {
    const item = el("li");
    const isLevel = moment.level !== undefined;
    const mark = el("span", `moved ${moment.by < 0 ? "down" : "up"}`, moment.by < 0 ? "▼" : "▲");
    mark.ariaLabel = moment.by < 0 ? "down" : "up";
    item.append(
      mark,
      el(isLevel ? "strong" : "span", "", isLevel ? `Level ${moment.level}: ${titleOf(person, moment.level)}` : moment.text),
      el("time", "", on.when(moment.at)),
    );
    const changes = PARTS.filter(([id]) => Math.abs(moment.parts?.[id] ?? 0) >= 0.05).map(
      ([id, label]) => `${label} ${moment.parts[id] < 0 ? "−" : "+"}${Math.abs(moment.parts[id]).toFixed(1)}`,
    );
    if (changes.length) item.append(el("small", "", changes.join(", ")));
    list.append(item);
  }
  const close = el("form", "buttons");
  close.method = "dialog";
  close.append(el("button", "main", "Close"));
  const title = el("h2", "", `You and ${person.name}`);
  title.id = "history-title";
  const first = bond.first && new Date(bond.first).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
  const lead = el("p", "next", first ? `First chat on ${first}` : `You haven't talked to ${person.name} yet.`);
  box.replaceChildren(title, lead, list, close);
  box.showModal();
}

// ---- Reaching a new level ----

const waiting = []; // in a group several people can reach one at once
let closing;

// Shows the moment on top of everything, calls included, without taking the keyboard away.
export function celebrate(person, level, draw) {
  waiting.push([person, level, draw]);
  if (waiting.length === 1) showNext();
}

function showNext() {
  const box = document.getElementById("level-up");
  clearTimeout(closing);
  if (box.matches(":popover-open")) box.hidePopover();
  if (!waiting.length) return;
  const [person, level, draw] = waiting[0];
  const done = () => {
    waiting.shift();
    showNext();
  };
  const picture = el("span", "avatar");
  picture.setAttribute("aria-hidden", "true");
  draw(picture, person);
  const bits = el("span", "bits");
  bits.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 18; i++) {
    const bit = el("i");
    bit.style.cssText = `--turn: ${i * 20}deg; --far: ${6 + (i % 3) * 2}rem; --hue: ${(i * 67) % 360}`;
    bits.append(bit);
  }
  box.replaceChildren(
    bits,
    picture,
    el("p", "reached", `Level ${level} with ${person.name}`),
    el("strong", "", titleOf(person, level)),
    el("p", "", LEVELS[level][2]),
  );
  if (hasWaiting(person.id)) box.append(el("p", "unlock", `You earned ${brings(person, level)}. Open it in the chat.`));
  box.append(iconButton("close", "Close", done));
  box.showPopover();
  closing = setTimeout(done, 7000);
}
