// What you earn with each person as your level rises: a card at every level, a place you build
// together, adventures and powers. earn.js says what opens when, rewards.py writes the words.
// Everything earned stays, also when the level drops or the relationship is reset.
import { titleOf } from "./bonds.js";
import { drawCard, hiddenSide, lean } from "./cards.js";
import { TOP, countOpen, momentAt, openedAt, pickMoments, rarity, fits, waiting } from "./earn.js";
import { el, icon, plain } from "./format.js";
import { takeNews } from "./news.js";
import { go, iconButton, personRow, sure, toast } from "./panels.js";
import { scene } from "./scenes.js";

const $ = (id) => document.getElementById(id);
const CHOICES = 4; // the same as in rewards.py
const LINES = 60; // of the chats sent to pick the moments for cards from
const PER_ROOM = 16; // things in one room
const KEPT_ANSWERS = 50; // per power

// Per person { opened: level, cards, stories, powers, things }:
//   cards    { level, title, moment: [{ mine, text }], at }
//   stories  { story, at, scenes: [{ text, choice }], text, choices, title }, with a title once it ended
//   powers   { power, text, answer, at }
//   things   { room, emoji, name, note, mine, say, at }
function load() {
  try {
    return JSON.parse(localStorage.getItem("rewards")) ?? {};
  } catch {
    return {};
  }
}
const saved = load();
takeNews("rewards", saved, load);
let gives = {}; // what each person has, from the server
let app = {}; // people(), draw(node, person), describe(person), route(), when(at), hue(id), best(id), lines(id), changed(id)

const shelfOf = (id) => ({ opened: 0, cards: [], stories: [], powers: [], things: [], ...saved[id] });

function change(id, act) {
  const shelf = (saved[id] = shelfOf(id));
  act(shelf);
  try {
    localStorage.setItem("rewards", JSON.stringify(saved));
  } catch {
    toast("This browser has no room left, so your rewards could not be saved");
  }
  return shelf;
}

const personOf = (id) => app.people?.().find((p) => p.id === id);
// Nothing waits before they have said something that can go on a card.
function pending(id) {
  const { opened } = shelfOf(id);
  const met = gives[id] && (opened || app.lines(id).some((line) => !line.mine && fits(line.text)));
  return met ? waiting(app.best(id), opened) : [];
}

export const hasWaiting = (id) => pending(id).length > 0;

// The number on the status window.
export const rewardCount = (id) => {
  const { opened, cards } = shelfOf(id);
  return gives[id] ? countOpen(cards.length, opened, gives[id]) : cards.length;
};

// What a level brings, in words, for the level list and the level-up moment.
export function brings(person, level) {
  const what = gives[person.id] && openedAt(level, gives[person.id]);
  const grade = rarity(level).toLowerCase();
  const card = `${/^[aeiou]/.test(grade) ? "an" : "a"} ${grade} card`;
  if (!what) return card;
  const [kind, , item] = what;
  return `${card} and ${{ rooms: "a room in your place", stories: "the adventure", powers: "the power" }[kind]}: ${item.name ?? item.title}`;
}

// Things you two did, told to them so that they can bring them up in the chat.
export function together(id) {
  const { stories, things } = shelfOf(id);
  const mine = gives[id];
  if (!mine) return [];
  const told = stories.filter((s) => s.title).slice(-3);
  const put = things.slice(-6);
  return [
    ...told.map((s) => `An adventure you two played, "${mine.stories[s.story].title}", ended as "${s.title}". Their last choice: ${s.scenes.at(-1)?.choice ?? ""}`),
    ...put.map((t) => `In "${mine.place.name}", the place you two are building, ${t.mine ? "they" : "you"} put: ${t.name}`),
  ].map((line) => line.slice(0, 300));
}

export function eraseRewards(id) {
  delete saved[id];
  localStorage.setItem("rewards", JSON.stringify(saved));
}

async function ask(what, body, wait = 100_000) {
  let response;
  try {
    response = await fetch(`/api/rewards/${what}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, route: app.route() }),
      signal: AbortSignal.timeout(wait),
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" ? "That took too long. Try again." : "TalkVerse is not running. Start it again.");
  }
  if (response.ok) return response.json();
  const { detail } = await response.json().catch(() => ({}));
  throw new Error(typeof detail === "string" ? detail : `That could not be done (${response.status}).`);
}

function button(label, act, className = "main") {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
}

const avatar = (person) => {
  const node = el("span", "avatar");
  node.setAttribute("aria-hidden", "true");
  app.draw(node, person);
  return node;
};

// ---- Cards ----

// The backdrop on some cards comes from what that person has.
function sceneFor(person, level) {
  const mine = gives[person.id];
  const all = mine ? [...mine.rooms, ...mine.stories].map((item) => item.scene) : ["room"];
  return openedAt(level, mine)?.[2].scene ?? all[level % all.length];
}

const looks = (person) => ({ draw: app.draw, describe: app.describe, hue: app.hue, scene: (level) => sceneFor(person, level) });
const small = (person, card) => drawCard(person, card, looks(person));

// A card to hold: it leans to the pointer, and a press turns it over.
function stand(person, card, wrapped = false) {
  const node = button("", () => (node.classList.contains("wrapped") ? node.unwrap?.() : turn()), "stand");
  node.dataset.rarity = rarity(card.level).toLowerCase();
  const held = drawCard(person, card, looks(person), true);
  held.classList.add("leans");
  lean(held);
  const label = () => {
    const over = held.classList.contains("over");
    const moment = (card.moment ?? []).map((m) => `${m.mine ? "You" : person.name}: ${m.text}`).join(" ");
    node.ariaLabel = over ? `${moment} Turn to the picture` : `${card.title}, ${rarity(card.level)}. Turn over to read the moment`;
  };
  function turn() {
    held.classList.toggle("over");
    label();
  }
  if (wrapped) {
    // Its back stays hidden until the card has been turned to the front.
    held.classList.add("over");
    const cover = hiddenSide(card.level);
    held.querySelector(".body3d").append(cover);
    node.classList.add("wrapped");
    node.ariaLabel = `Open the card for level ${card.level}`;
    node.open = () => {
      node.classList.remove("wrapped");
      node.classList.add("opened");
      turn();
      setTimeout(() => cover.remove(), 700);
    };
  } else label();
  node.append(el("i", "rays"), held, el("i", "flash"));
  return node;
}

function lockedCard(level) {
  const node = el("div", "tcg locked");
  node.append(icon("lock"), el("strong", "", `Level ${level}`), el("span", "", rarity(level)));
  return node;
}

// Picks real moments for the cards of these levels, and turns them into cards.
async function makeCards(person, levels) {
  const used = new Set(shelfOf(person.id).cards.flatMap((c) => (c.moment ?? []).filter((m) => !m.mine).map((m) => m.text)));
  const lines = app
    .lines(person.id)
    .map((line) => ({ ...line, text: plain(line.text).replace(/\s+/g, " ").trim() }))
    .filter((line) => line.text && !used.has(line.text))
    .slice(-LINES);
  let picks = [];
  if (lines.some((line) => !line.mine && fits(line.text))) {
    try {
      const chat = lines.map(({ mine, text }) => ({ mine: Boolean(mine), text: text.slice(0, 1000) }));
      const { cards } = await ask("cards", { person: person.id, chat, count: levels.length }, 25_000);
      picks = cards.filter(({ at }) => lines[at] && fits(lines[at].text));
    } catch {
      // A card never waits for a service. The moments are picked here instead.
    }
  }
  const taken = new Set(picks.map((p) => lines[p.at].text));
  for (const at of pickMoments(lines, LINES)) {
    if (picks.length >= levels.length) break;
    if (!taken.has(lines[at].text)) picks.push({ at });
    taken.add(lines[at].text);
  }
  return levels.map((level, i) => ({
    level,
    title: picks[i]?.title ?? titleOf(person, level),
    moment: picks[i] ? momentAt(lines, picks[i].at) : [],
    at: Date.now(),
  }));
}

// ---- Opening what a new level brought ----

const reveal = el("dialog");
reveal.id = "reveal";
const opening = new Set();

async function openWaiting(id) {
  const person = personOf(id);
  const levels = pending(id);
  if (!person || !levels.length || opening.has(id)) return;
  opening.add(id);
  const waitingCard = stand(person, { level: levels[0], title: "", moment: [], at: 0 }, true);
  waitingCard.classList.add("busy");
  waitingCard.disabled = true;
  reveal.replaceChildren(el("p", "from", `${person.name} is choosing a moment to remember…`), waitingCard);
  reveal.showModal();
  const cards = await makeCards(person, levels);
  opening.delete(id);
  // Saved before anything is shown, so closing early loses nothing.
  change(id, (shelf) => {
    shelf.cards.push(...cards);
    shelf.opened = levels.at(-1);
  });
  drawPanel();
  app.changed(id);
  if (reveal.open) turnOver(person, cards);
}

function turnOver(person, [card, ...rest]) {
  const also = openedAt(card.level, gives[person.id]);
  const holder = stand(person, card, true);
  holder.unwrap = () => {
    holder.open();
    hint.replaceChildren(...found);
    hint.querySelector(".main").focus({ focusVisible: false });
  };
  const found = [];
  if (also) {
    const [kind, , item] = also;
    const what = { rooms: "A room opened in your place", stories: "You can play a new adventure", powers: "You have a new power" }[kind];
    found.push(el("p", "", `${what}: ${item.name ?? item.title}`));
  }
  found.push(el("p", "", "Press the card to turn it over and read the moment."));
  const acts = el("div", "buttons");
  acts.append(
    button("See all rewards", () => {
      reveal.close();
      openRewards(person.id, also?.[0] ?? "cards");
    }, "plain"),
    rest.length ? button(`Next card (${rest.length} left)`, () => turnOver(person, rest)) : button("Done", () => reveal.close()),
  );
  found.push(acts);
  const hint = el("div", "hint");
  hint.append(el("p", "", `A ${rarity(card.level).toLowerCase()} card. Press it to open.`.replace("A u", "An u").replace("A e", "An e")));
  reveal.replaceChildren(el("p", "from", `Level ${card.level} with ${person.name}`), holder, hint);
  holder.focus({ focusVisible: false });
}

// A line in the chat while something is waiting. Null when nothing is.
export function waitingNote(ids) {
  const who = ids.map(personOf).filter((p) => p && pending(p.id).length);
  if (!who.length) return null;
  $("rewards-new").hidden = false;
  const note = el("p", "reward-note");
  // A big group could fill the screen with these, so the rest are behind one button.
  const most = who.length > 3 ? 2 : 3;
  for (const p of who.slice(0, most)) {
    const { length } = pending(p.id);
    const open = button(length === 1 ? `Open your reward from ${p.name}` : `Open ${length} rewards from ${p.name}`, () => openWaiting(p.id), "");
    open.prepend(icon("gift"));
    note.append(open);
  }
  if (who.length > most) note.append(button(`${who.length - most} more people have one`, () => go("rewards-panel"), ""));
  return note;
}

// ---- Everything from one person ----

const TABS = [["cards", "Cards"], ["stories", "Adventures"], ["powers", "Powers"], ["rooms", "Place"]];
const box = el("dialog");
box.id = "rewards";
let shown = { id: null, tab: "cards" };

export function openRewards(id, tab = "cards") {
  if (!personOf(id)) return;
  shown = { id, tab };
  draw();
  if (!box.open) box.showModal();
}

const opensAt = (level) => el("p", "opens", `Opens at level ${level}`);

function draw() {
  const { id, tab } = shown;
  const person = personOf(id);
  const shelf = shelfOf(id);
  const head = el("header");
  const name = el("div");
  const title = el("h2", "", `You and ${person.name}`);
  title.id = "rewards-title";
  name.append(title, el("p", "", `${shelf.cards.length} of ${TOP} cards, ${rewardCount(id)} rewards in all`));
  head.append(avatar(person), name, iconButton("close", "Close", () => box.close()));
  const tabs = el("nav");
  tabs.ariaLabel = "Kinds of rewards";
  for (const [key, label] of TABS) {
    const one = button(label, () => openRewards(id, key), "");
    if (key === tab) one.setAttribute("aria-current", "page");
    tabs.append(one);
  }
  const body = el("div", "body");
  body.append(...{ cards: cardsTab, stories: storiesTab, powers: powersTab, rooms: placeTab }[tab](person, shelf, gives[id]));
  const { length } = pending(id);
  if (length) {
    const open = button(length === 1 ? "Open your new reward" : `Open ${length} new rewards`, () => {
      box.close();
      openWaiting(id);
    });
    open.prepend(icon("gift"));
    open.classList.add("fresh");
    body.prepend(open);
  }
  box.replaceChildren(head, tabs, body);
  tabs.querySelector("[aria-current]").focus({ focusVisible: false });
}

function cardsTab(person, shelf) {
  const grid = el("div", "album");
  for (let level = 1; level <= TOP; level++) {
    const card = shelf.cards.find((c) => c.level === level);
    if (!card) {
      grid.append(lockedCard(level));
      continue;
    }
    const holder = button("", () => {
      const hint = el("div", "hint");
      hint.append(el("p", "", "Press the card to turn it over and read the moment."), button("Close", () => reveal.close()));
      reveal.replaceChildren(stand(person, card), hint);
      reveal.showModal();
    }, "holder");
    holder.ariaLabel = `${card.title}, ${rarity(level)}, level ${level}`;
    holder.append(small(person, card));
    grid.append(holder);
  }
  return [grid];
}

// ---- Adventures ----

function storiesTab(person, shelf, { stories }) {
  return stories.map((story, i) => {
    const row = el("section", "story-row");
    const text = el("div");
    text.append(el("h3", "", story.title), el("p", "", story.premise));
    row.append(scene(story.scene, i + 1), text);
    if (shelf.opened < story.level) {
      row.classList.add("closed");
      text.append(opensAt(story.level));
      return row;
    }
    const played = shelf.stories.filter((s) => s.story === i);
    const open = played.find((s) => !s.title);
    const acts = el("div", "acts");
    acts.append(button(open ? "Continue" : played.length ? "Play again" : "Start", () => play(person, i, open)));
    text.append(acts);
    if (played.some((s) => s.title)) {
      const list = el("ul", "endings");
      for (const done of played.filter((s) => s.title)) {
        const item = el("li");
        item.append(button(done.title, () => play(person, i, done), "link"), el("small", "", app.when(done.at)));
        list.append(item);
      }
      text.append(el("h4", "", "Endings you found"), list);
    }
    return row;
  });
}

const paragraphs = (text) => text.split(/\n{2,}/).map((part) => el("p", "", part));

function play(person, index, run = { story: index, at: Date.now(), scenes: [], text: "", choices: [] }) {
  const story = gives[person.id].stories[index];
  const body = box.querySelector(".body");
  const page = el("article", "tale");
  const here = () => page.isConnected && box.open;

  const keep = () =>
    change(person.id, (shelf) => {
      const at = shelf.stories.findIndex((s) => s.at === run.at);
      if (at >= 0) shelf.stories[at] = run;
      else shelf.stories.push(run);
    });

  async function next(choice) {
    // The choice joins the story only once the next scene is there, so a failure loses nothing.
    const past = choice ? [...run.scenes, { text: run.text, choice }] : run.scenes;
    show(choice || "…");
    try {
      const { text, choices, title } = await ask("story", { person: person.id, story: index, past });
      const over = past.length >= CHOICES;
      run = { ...run, scenes: past, text, choices: over ? [] : choices, ...(over && { title: title || "The end", at: run.at }) };
      keep();
      if (over) {
        drawPanel();
        app.changed(person.id);
      }
      if (here()) show();
    } catch (error) {
      if (here()) show("", error.message, () => next(choice));
    }
  }

  function show(busy = "", problem = "", again = null) {
    const nodes = [scene(story.scene, index + 1), el("h3", "", story.title)];
    if (!run.text) nodes.push(...paragraphs(story.premise));
    for (const past of run.scenes) nodes.push(...paragraphs(past.text), el("p", "chose", past.choice));
    const latest = el("section", "latest");
    if (run.title) latest.append(el("h4", "", run.title));
    if (run.text) latest.append(...paragraphs(run.text));
    nodes.push(latest);
    if (busy) {
      if (run.text) nodes.push(el("p", "chose", busy));
      const dots = el("p", "waiting", `${person.name} is thinking what happens next…`);
      dots.role = "status";
      nodes.push(dots);
    } else if (problem) {
      const note = el("p", "problem", `${problem} `);
      note.role = "alert";
      nodes.push(note, button("Try again", again));
    } else if (run.title) {
      const acts = el("div", "acts");
      acts.append(button("Back to adventures", () => openRewards(person.id, "stories")), button("Play again", () => play(person, index), "plain"));
      nodes.push(el("p", "opens", `Saved. ${person.name} will remember this ending.`), acts);
    } else {
      const choices = el("div", "choices");
      choices.append(...run.choices.map((choice) => button(choice, () => next(choice), "choice")));
      const own = el("form", "own");
      const field = el("input");
      Object.assign(field, { type: "text", maxLength: 200, placeholder: "Or do something else", ariaLabel: "Do something else", autocomplete: "off" });
      own.append(field, iconButton("send", "Do it", () => {}));
      own.lastChild.type = "submit";
      own.addEventListener("submit", (event) => {
        event.preventDefault();
        if (field.value.trim()) next(field.value.trim());
      });
      choices.append(own);
      nodes.push(choices, el("p", "opens", `Choice ${run.scenes.length + 1} of ${CHOICES}. You can close this and go on later.`));
    }
    page.replaceChildren(...nodes);
    if (run.scenes.length || busy) (busy ? page.lastChild : latest).scrollIntoView({ block: busy ? "end" : "start" });
  }

  body.replaceChildren(button("All adventures", () => openRewards(person.id, "stories"), "link"), page);
  body.scrollTop = 0;
  if (run.text) show();
  else next();
}

// ---- Powers ----

function powersTab(person, shelf, { powers }) {
  return powers.map((power, i) => {
    const row = el("section", "power");
    const head = el("div", "power-head");
    const words = el("div");
    words.append(el("h3", "", power.title), el("p", "", `${power.does}.`));
    head.append(el("span", "sign", power.emoji), words);
    row.append(head);
    if (shelf.opened < power.level) {
      row.classList.add("closed");
      words.append(opensAt(power.level));
      return row;
    }
    const form = el("form");
    const field = el("textarea");
    Object.assign(field, { rows: 2, maxLength: 4000, required: true, placeholder: power.give, ariaLabel: power.give });
    const use = el("button", "main", "Use it");
    const note = el("p", "problem");
    note.role = "status";
    form.append(field, use, note);
    const list = el("div", "answers");
    const drawAnswers = () =>
      list.replaceChildren(
        ...shelfOf(person.id).powers.filter((a) => a.power === i).toReversed().map((a, at) => {
          const item = el("details");
          item.open = at === 0;
          const acts = el("div", "acts");
          acts.append(
            button("Copy", () => navigator.clipboard.writeText(a.answer).then(() => toast("Copied")), "link"),
            button("Delete", async () => {
              if (!(await sure("Delete this answer?", "It cannot be undone.", "Delete"))) return;
              change(person.id, (s) => { s.powers = s.powers.filter((other) => other.at !== a.at); });
              drawAnswers();
            }, "link danger"),
          );
          const summary = el("summary");
          summary.append(el("span", "", a.text), el("small", "", app.when(a.at)));
          item.append(summary, ...paragraphs(plain(a.answer)), acts);
          return item;
        }),
      );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = field.value.trim();
      if (!text) return;
      use.disabled = true;
      note.textContent = `${person.name} is on it…`;
      try {
        const { text: answer } = await ask("power", { person: person.id, power: i, text });
        change(person.id, (s) => {
          s.powers.push({ power: i, text, answer, at: Date.now() });
          const same = s.powers.filter((a) => a.power === i);
          if (same.length > KEPT_ANSWERS) s.powers.splice(s.powers.indexOf(same[0]), 1);
        });
        field.value = "";
        note.textContent = "";
        drawAnswers();
      } catch (error) {
        note.textContent = error.message;
      } finally {
        use.disabled = false;
      }
    });
    drawAnswers();
    row.append(form, list);
    return row;
  });
}

// ---- The place ----

const EMOJI = /^\p{RGI_Emoji}$/v;
const SUGGESTED = "🪑 🛏️ 🕯️ 🖼️ 🪴 🌳 🎸 🎹 📚 🏆 🧸 🐈 🐕 🐉 🚲 🗿 🧭 💡 📻 📷 ☕ 🍕 🎁 💎".split(" ");

function placeTab(person, shelf, { place, rooms }) {
  const lead = el("p", "lead", `${place.name}. Put things in it, and ${person.name} answers with something of their own.`);
  const plan = el("div", "place");
  plan.dataset.shape = place.shape;
  const about = el("div", "about-thing");
  about.role = "status";
  const openRooms = rooms.filter((room) => room.level <= shelf.opened).length;
  let into = Math.max(0, Math.min(openRooms - 1, shown.room ?? openRooms - 1));

  const thingsIn = (room) => shelfOf(person.id).things.filter((t) => t.room === room);
  const tell = (t) => {
    about.replaceChildren(el("strong", "", `${t.emoji} ${t.name}`));
    about.append(el("span", "", t.mine ? `You put it here ${app.when(t.at)}${t.note ? `: “${t.note}”` : ""}` : `From ${person.name}${t.at ? `, ${app.when(t.at)}` : ""}`));
    if (t.say) about.append(el("p", "", `${person.name}: ${t.say}`));
    if (t.at) {
      about.append(button("Take it away", async () => {
        if (!(await sure(`Take ${t.name} away?`, "It cannot be undone.", "Take it away"))) return;
        change(person.id, (s) => { s.things = s.things.filter((o) => !(o.at === t.at && o.mine === t.mine && o.name === t.name)); });
        about.replaceChildren();
        drawRooms();
      }, "link danger"));
    }
  };

  function drawRooms() {
    plan.replaceChildren(
      ...rooms.map((room, i) => {
        const node = el("section", "place-room");
        const isOpen = i < openRooms;
        if (!isOpen) {
          node.classList.add("closed");
          node.append(icon("lock"), el("strong", "", room.name), opensAt(room.level));
          return node;
        }
        const pick = button(room.name, () => {
          into = shown.room = i;
          drawRooms();
        }, "room-name");
        pick.setAttribute("aria-pressed", String(i === into));
        const floor = el("div", "things");
        const all = [{ emoji: room.emoji, name: room.thing, mine: false }, ...thingsIn(i)];
        floor.append(
          ...all.map((t) => {
            const thing = button(t.emoji, () => tell(t), "thing");
            thing.ariaLabel = thing.title = t.name;
            return thing;
          }),
        );
        node.append(scene(room.scene, i + 1), floor, pick);
        return node;
      }),
    );
    submit.textContent = openRooms ? `Put it in ${rooms[into].name.replace(/^The /, "the ")}` : "Put it in";
  }

  const form = el("form", "furnish");
  const emoji = el("input");
  const picks = el("div", "picks");
  picks.append(...SUGGESTED.map((sign) => button(sign, () => {
    emoji.value = sign;
    name.focus();
  }, "")));
  Object.assign(emoji, { type: "text", required: true, value: SUGGESTED[Math.floor(Math.random() * SUGGESTED.length)], ariaLabel: "How it looks, any emoji", title: "Any emoji", className: "emoji-field" });
  emoji.addEventListener("focus", () => emoji.select());
  const name = Object.assign(el("input"), { type: "text", required: true, maxLength: 60, placeholder: "What is it?", ariaLabel: "What is it?", autocomplete: "off" });
  const why = Object.assign(el("input"), { type: "text", maxLength: 160, placeholder: "Why it belongs here (optional)", ariaLabel: "Why it belongs here", autocomplete: "off" });
  const submit = el("button", "main");
  const note = el("p", "problem");
  note.role = "status";
  form.append(emoji, name, picks, why, submit, note);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const sign = emoji.value.trim();
    if (!EMOJI.test(sign)) return void (note.textContent = "Pick one emoji for how it looks.");
    if (!name.value.trim()) return void (note.textContent = "Give it a name.");
    if (thingsIn(into).length >= PER_ROOM) return void (note.textContent = "This room is full. Pick another one, or take something away.");
    const mine = { room: into, emoji: sign, name: name.value.trim(), note: why.value.trim(), mine: true, at: Date.now() };
    const before = [rooms[into].thing, ...thingsIn(into).map((t) => t.name)];
    change(person.id, (s) => s.things.push(mine));
    name.value = why.value = "";
    drawRooms();
    submit.disabled = true;
    note.textContent = `${person.name} is having a look…`;
    try {
      const { say, add } = await ask("place", { person: person.id, room: mine.room, thing: mine.name, note: mine.note, things: before });
      let theirs = null;
      change(person.id, (s) => {
        const own = s.things.find((t) => t.at === mine.at && t.mine);
        if (own && say) own.say = say;
        if (add) s.things.push((theirs = { room: mine.room, emoji: EMOJI.test(add.emoji) ? add.emoji : "🎁", name: add.name, mine: false, say, at: Date.now() }));
      });
      note.textContent = "";
      if (theirs) tell(theirs);
      else tell({ ...mine, say });
    } catch (error) {
      note.textContent = `Yours is in. ${person.name} could not answer: ${error.message}`;
    } finally {
      submit.disabled = false;
      drawRooms();
    }
  });
  drawRooms();
  const side = el("div", "side");
  side.append(...(openRooms ? [form] : []), about);
  const both = el("div", "place-tab");
  both.append(plan, side);
  return [lead, both];
}

// ---- On the contact page and in the bar on the left ----

export function fillRewards(holder) {
  const id = holder?.dataset.person;
  const person = id && personOf(id);
  if (!person || !gives[id]) return;
  const { cards } = shelfOf(id);
  const { length } = pending(id);
  const strip = el("div", "strip");
  strip.append(...cards.toSorted((a, b) => b.level - a.level).slice(0, 3).map((card) => small(person, card)));
  const next = Math.min(TOP, Math.max(app.best(id), shelfOf(id).opened) + 1);
  holder.replaceChildren(el("h3", "", "Rewards"));
  if (cards.length) holder.append(strip);
  else holder.append(el("p", "next", length ? "Your first rewards are waiting." : `Reach level ${next} for ${brings(person, next)}.`));
  if (length) {
    const open = button(length === 1 ? "Open your new reward" : `Open ${length} new rewards`, () => openWaiting(id));
    open.prepend(icon("gift"));
    holder.append(open);
  }
  holder.append(button("See all rewards", () => openRewards(id), "plain"));
}

function drawPanel() {
  const all = (app.people?.() ?? [])
    .map((person) => ({ person, shelf: shelfOf(person.id), fresh: pending(person.id).length }))
    .filter(({ shelf, fresh }) => shelf.cards.length || fresh)
    .sort((a, b) => b.fresh - a.fresh || b.shelf.opened - a.shelf.opened || a.person.name.localeCompare(b.person.name));
  $("rewards-new").hidden = !all.some(({ fresh }) => fresh);
  const rows = all.map(({ person, shelf, fresh }) => {
    const ended = shelf.stories.filter((s) => s.title).length;
    const parts = [`${shelf.cards.length} of ${TOP} cards`, ended && `${ended} ${ended === 1 ? "ending" : "endings"}`, shelf.things.length && `${shelf.things.length} things in your place`];
    const row = personRow(app.draw, person, fresh ? "New rewards to open" : parts.filter(Boolean).join(", "), ...(fresh ? [el("span", "badge", String(fresh))] : []));
    row.classList.toggle("unread", Boolean(fresh));
    row.addEventListener("click", () => (fresh ? openWaiting(person.id) : openRewards(person.id)));
    return row;
  });
  const total = all.reduce((sum, { shelf }) => sum + shelf.cards.length, 0);
  if (rows.length) rows.unshift(el("p", "label", `${total} ${total === 1 ? "card" : "cards"} collected`));
  else rows.push(el("p", "empty", "Chat with someone to earn your first card. Each new level brings another, and a place, an adventure or a power."));
  $("rewards-list").replaceChildren(...rows);
}

// ---- Starting ----

// Reads what everyone gives. Also needed after someone was added or changed.
export async function loadRewards() {
  if (!app.people) return; // still starting
  try {
    gives = await (await fetch("/api/rewards")).json();
  } catch {
    // The app is not running, which the chats already say.
  }
  drawPanel();
  // A chat that was opened before this arrived now offers what is waiting.
  for (const { id } of app.people()) if (hasWaiting(id)) app.changed(id);
}

export async function startRewards(hooks) {
  app = hooks;
  document.body.append(box, reveal);
  box.setAttribute("aria-labelledby", "rewards-title");
  reveal.ariaLabel = "Your card";
  $("rewards-panel").addEventListener("shown", drawPanel);
  document.addEventListener("news-taken", ({ detail }) => (detail.has("rewards") || detail.has("bonds")) && drawPanel());
  document.addEventListener("level", ({ detail: { person } }) => {
    drawPanel();
    app.changed(person.id);
  });
  await loadRewards();
}
