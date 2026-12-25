import { Lines, el, format, onlyEmoji, plain } from "./format.js";
import { editGroup, groups } from "./groups.js";
import { Turns } from "./turns.js";

const $ = (id) => document.getElementById(id);
const APP = document.title;
const input = $("input");
const log = $("log");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const KEEP = 400; // messages kept per chat
const PICKS = "😂 🤣 😭 😅 😊 😍 🥰 😘 😎 🤔 🙄 😏 😬 😴 🤯 😡 🥺 😳 🤡 💀 👀 🔥 ✨ 💯 ❤️ 💔 👍 👎 👏 🙏 💪 🤝 🎉 🚀 ☕ 🍕 🫶 🤷 🤦 👋".split(" ");

let people = [];
let routes = [];
let current = null; // id of the open chat
let lastKey = 0;
const chats = load();
const live = {}; // per chat: { timer, controller, typing } while a reply is on its way

// ---- Saved chats ----
// Each chat is { log: [{ role, text, at, reaction, by }], unread }. `by` is who spoke in a group.

function load() {
  try {
    return JSON.parse(localStorage.getItem("chats")) ?? {};
  } catch {
    return {};
  }
}

function save() {
  for (const chat of Object.values(chats)) chat.log.splice(0, chat.log.length - KEEP);
  try {
    localStorage.setItem("chats", JSON.stringify(chats));
  } catch {
    // Storage is full or blocked. The chat still works until the page closes.
  }
}

const chatOf = (id) => (chats[id] ??= { log: [], unread: 0 });
const personOf = (id) => people.find((p) => p.id === id);
const contactOf = (id) => groups.find((g) => g.id === id) ?? personOf(id);
// Who is in a group. Empty for a chat with one person.
const membersOf = (id) => (contactOf(id)?.members ?? []).map(personOf).filter(Boolean);
const nameOf = (id) => personOf(id)?.name ?? "Someone";
const runOf = (id) => (live[id] ??= {});

// ---- Times ----

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function day(at) {
  const midnight = (d) => new Date(d).setHours(0, 0, 0, 0);
  const ago = Math.round((midnight(Date.now()) - midnight(at)) / 86_400_000);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "long" });
}

function timeTag(at, text = clock(at)) {
  const tag = el("time", "", text);
  tag.dateTime = new Date(at).toISOString();
  return tag;
}

// ---- Contacts ----

function face(node, person) {
  let hue = 7;
  for (const letter of person.id) hue = (hue * 31 + letter.codePointAt(0)) % 360;
  node.style.setProperty("--hue", hue);
  node.textContent = person.name[0];
}

// The picture of a person, or two of its members for a group.
function portrait(node, contact) {
  const isGroup = Boolean(contact.members);
  node.classList.toggle("group", isGroup);
  if (!isGroup) return face(node, contact);
  node.replaceChildren(
    ...membersOf(contact.id).slice(0, 2).map((p) => {
      const small = el("span", "avatar");
      face(small, p);
      return small;
    }),
  );
}

function typingText(id) {
  const typing = live[id]?.typing;
  return typing && (typing === true ? "typing…" : `${nameOf(typing)} is typing…`);
}

function drawContacts() {
  const wanted = $("search").value.trim().toLowerCase();
  const latest = (p) => chats[p.id]?.log.at(-1)?.at ?? p.made ?? 0;
  const known = (p) => [p, ...membersOf(p.id)].map((x) => `${x.name} ${x.inspired_by ?? ""}`).join(" ");
  const shown = [...groups, ...people]
    .filter((p) => known(p).toLowerCase().includes(wanted))
    .sort((a, b) => latest(b) - latest(a));
  const focused = document.activeElement?.dataset?.person;
  $("contacts").replaceChildren(
    ...shown.map((p) => {
      const last = chats[p.id]?.log.at(-1);
      const unread = chats[p.id]?.unread ?? 0;
      const row = el("button", "contact");
      row.type = "button";
      row.dataset.person = p.id;
      row.setAttribute("aria-current", String(p.id === current));
      const avatar = el("span", "avatar");
      avatar.setAttribute("aria-hidden", "true");
      portrait(avatar, p);
      let preview = p.members ? membersOf(p.id).map((m) => m.name).join(", ") : p.summary;
      if (live[p.id]?.typing) preview = typingText(p.id);
      else if (last) {
        const from = last.role === "user" ? "You: " : last.by ? `${nameOf(last.by)}: ` : "";
        preview = from + plain(last.text);
      }
      row.append(avatar, el("strong", "", p.name), el("span", "last", preview));
      if (last) row.append(timeTag(last.at, day(last.at) === "Today" ? clock(last.at) : day(last.at)));
      if (unread) row.append(el("span", "badge", String(unread)));
      row.addEventListener("click", () => openChat(p.id));
      return row;
    }),
  );
  if (focused) $("contacts").querySelector(`[data-person="${CSS.escape(focused)}"]`)?.focus();
  const unread = Object.values(chats).reduce((sum, chat) => sum + chat.unread, 0);
  document.title = unread ? `(${unread}) ${APP}` : APP;
}

// ---- Open chat ----

const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 150;
const toBottom = () => log.scrollTo(0, log.scrollHeight);

// The picture and name above what someone says in a group.
function speaker(id) {
  const picture = el("span", "avatar");
  picture.setAttribute("aria-hidden", "true");
  const name = el("strong", "speaker", nameOf(id));
  face(picture, personOf(id) ?? { id, name: "?" });
  name.style.setProperty("--hue", picture.style.getPropertyValue("--hue"));
  return [picture, name];
}

function bubble(message, previous) {
  const mine = message.role === "user";
  const node = el("div", `bubble ${mine ? "mine" : "theirs"}`);
  if (previous?.role !== message.role || previous.by !== message.by) {
    node.classList.add("first");
    if (message.by) node.append(...speaker(message.by));
  }
  if (onlyEmoji(message.text)) node.classList.add("big");
  format(message.text, node);
  node.append(timeTag(message.at));
  if (message.reaction) {
    node.classList.add("reacted");
    node.append(el("span", "reaction", message.reaction));
  }
  return node;
}

function drawChat() {
  const messages = chatOf(current).log;
  log.classList.toggle("group", Boolean(contactOf(current).members));
  const nodes = [];
  messages.forEach((message, i) => {
    const previous = messages[i - 1];
    if (!previous || day(previous.at) !== day(message.at)) nodes.push(el("p", "day", day(message.at)));
    nodes.push(bubble(message, previous));
  });
  const run = live[current];
  if (run?.typing) {
    const dots = el("div", "bubble theirs first typing");
    if (personOf(run.typing)) dots.append(speaker(run.typing)[0]);
    dots.append(el("i"), el("i"), el("i"));
    nodes.push(dots);
  }
  if (run?.problem) {
    const note = el("p", "note", `${run.problem} `);
    const again = el("button", "", "Try again");
    again.type = "button";
    again.addEventListener("click", () => reply(current, run.nudge));
    note.append(again);
    nodes.push(note);
  }
  log.replaceChildren(...nodes);
  drawStatus();
}

function drawStatus() {
  const p = contactOf(current);
  let about = "AI companion";
  if (p.members) about = `AI group: ${[...membersOf(current).map((m) => m.name), "you"].join(", ")}`;
  if (p.inspired_by) {
    about = `AI inspired by ${p.inspired_by}`;
    if (p.character_from) about += `, a character from ${p.character_from}`;
  }
  $("status").textContent = typingText(current) || about;
}

// Redraws whatever a change to chat `id` touches.
function changed(id, { arrived = false } = {}) {
  if (id === current) {
    const follow = nearBottom();
    drawChat();
    if (arrived) [...log.querySelectorAll(".bubble:not(.typing)")].at(-1)?.classList.add("new");
    if (follow || arrived) toBottom();
  }
  drawContacts();
}

function openChat(id, { focus = true } = {}) {
  clearTimeout(live[current]?.idle);
  current = id;
  localStorage.setItem("person", id);
  document.body.classList.toggle("in-chat", focus);
  const p = contactOf(id);
  portrait($("avatar"), p);
  $("edit-group").hidden = !p.members;
  $("call").ariaLabel = $("call").title = p.members ? "Group call" : "Voice call";
  $("name").textContent = p.name;
  chatOf(id).unread = 0;
  save();
  drawChat();
  drawContacts();
  toBottom();
  if (focus) input.focus();
  // Someone who opens an empty chat and lingers gets a first message.
  if (!chatOf(id).log.length) textFirst(id, "open", 4000);
}

// ---- Replies ----

// The text of a message as the model sees it. In a group each line says who is speaking.
const content = (m) => (m.by ? `${nameOf(m.by)}: ${m.text}` : m.text);
const historyOf = (id) => chatOf(id).log.map((m) => ({ role: m.role, content: content(m) }));

// Tells the server who should answer.
function answering(id) {
  const { name, members } = contactOf(id);
  return members ? { group: membersOf(id).map((p) => p.id), group_name: name } : { personality: id };
}

const chosenRoute = () => document.querySelector("#routes input:checked")?.value || null;

export async function* events(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const text of lines) if (text) yield JSON.parse(text);
  }
}

function stop(id) {
  const run = runOf(id);
  clearTimeout(run.timer);
  clearTimeout(run.idle);
  run.controller?.abort();
  run.controller = null;
  run.typing = false;
  run.problem = "";
}

function send(text) {
  const id = current;
  // A new message interrupts a reply in progress. What already arrived stays, and the next reply
  // takes everything into account, as it would with a person.
  stop(id);
  chatOf(id).log.push({ role: "user", text, at: Date.now() });
  save();
  changed(id, { arrived: true });
  answerSoon(id);
}

// Waits a moment in case another message follows straight away.
function answerSoon(id) {
  runOf(id).timer = setTimeout(() => {
    const stillTyping = id === current && input.value.trim() && Date.now() - lastKey < 2000;
    if (stillTyping) answerSoon(id);
    else reply(id);
  }, 500);
}

// The model marks an emoji reaction to the last message as [react 😂].
const REACT = /^\[react\s+(\p{RGI_Emoji})\]\s*/v;

async function reply(id, nudge = null) {
  stop(id);
  const run = runOf(id);
  const controller = (run.controller = new AbortController());
  const { name, members } = contactOf(id);
  const chat = chatOf(id);
  run.nudge = nudge;
  if (members && !membersOf(id).length) {
    run.problem = "Nobody is left in this group. Add someone first.";
    return changed(id);
  }
  const turns = members && new Turns(membersOf(id), people);
  run.typing = true;
  changed(id);

  let shownAt = 0;
  async function deliver(line) {
    const turn = turns
      ? turns.take(line)
      : { text: line.replace(new RegExp(`^${RegExp.escape?.(name) ?? name}:\\s+`), "") };
    if (!turn) return;
    let { by, text } = turn;
    const reaction = text.match(REACT);
    if (reaction) {
      const target = chat.log.findLast((m) => m.role === "user");
      if (target && !(by && target.reaction?.includes(reaction[1]))) {
        // Several people in a group can each react.
        target.reaction = (by ? (target.reaction ?? "") : "") + reaction[1];
      }
      text = text.slice(reaction[0].length);
    }
    if (text) {
      // The first message lands at once. Later ones take roughly as long as typing them quickly.
      const pause = shownAt ? Math.min(2200, 350 + 28 * text.length) - (Date.now() - shownAt) : 0;
      if (pause > 0) {
        if (by) {
          run.typing = by;
          changed(id);
        }
        await sleep(pause);
      }
      if (controller.signal.aborted) return;
      shownAt = Date.now();
      chat.log.push({ role: "assistant", text, at: shownAt, by });
      run.typing = true;
      if (id !== current || document.hidden) chat.unread += 1;
    }
    save();
    changed(id, { arrived: Boolean(text) });
  }

  const lines = new Lines();
  let problem = "";
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: historyOf(id),
        route: chosenRoute(),
        ...answering(id),
        nudge,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`The message could not be sent (${response.status}).`);
    const switched = [];
    for await (const event of events(response)) {
      if (event.type === "switch") switched.push(`${event.label}: ${event.reason}.`);
      if (event.type === "error") problem = event.message;
      if (event.type === "start") {
        const seconds = (event.wait_ms / 1000).toFixed(1);
        $("last-route").textContent =
          `Last reply: ${event.label}, started in ${seconds} s. ${switched.join(" ")}`;
      }
      if (event.type === "token") {
        for (const line of lines.push(event.text)) await deliver(line);
      }
      if (controller.signal.aborted) return;
    }
    if (!problem) for (const line of lines.rest()) await deliver(line);
  } catch (error) {
    if (controller.signal.aborted) return;
    problem =
      error instanceof TypeError
        ? "The companion is not running. Start it again."
        : error.message;
  }
  if (controller.signal.aborted) return;
  run.controller = null;
  run.typing = false;
  // Nobody asked for a message that was going to come unprompted, so its failure stays quiet.
  run.problem = nudge ? "" : problem;
  changed(id);
  if (!nudge && !problem) textFirst(id, "quiet", 100_000 + Math.random() * 120_000);
}

// ---- Texting first ----

// Sends at most one unprompted message, and none if the person left, is typing or turned it off.
function textFirst(id, kind, delay) {
  const run = runOf(id);
  clearTimeout(run.idle);
  run.idle = setTimeout(() => {
    const busy = run.typing || input.value.trim() || document.hidden || id !== current;
    if (!busy && $("texts-first").checked) reply(id, kind);
  }, delay);
}

// ---- Writing ----

function resize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}

function showEmoji(show) {
  $("emoji").hidden = !show;
  $("open-emoji").setAttribute("aria-expanded", String(show));
}

input.addEventListener("input", () => {
  lastKey = Date.now();
  resize();
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || !current) return;
  input.value = "";
  resize();
  showEmoji(false);
  send(text);
  input.focus();
});

for (const emoji of PICKS) {
  const button = el("button", "", emoji);
  button.type = "button";
  button.addEventListener("click", () => {
    input.setRangeText(emoji, input.selectionStart, input.selectionEnd, "end");
    input.focus();
  });
  $("emoji").append(button);
}
$("open-emoji").addEventListener("click", () => showEmoji($("emoji").hidden));
document.addEventListener("click", (event) => {
  if (!event.target.closest("#emoji, #open-emoji")) showEmoji(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") showEmoji(false);
});

// ---- Everything else ----

$("search").addEventListener("input", drawContacts);
$("back").addEventListener("click", () => document.body.classList.remove("in-chat"));
$("open-settings").addEventListener("click", () => $("settings").showModal());

const groupEvents = {
  draw: face,
  saved(group) {
    stop(group.id);
    openChat(group.id);
  },
  removed(group) {
    stop(group.id);
    delete chats[group.id];
    save();
    openChat(people[0].id, { focus: false });
  },
};
$("new-group").addEventListener("click", () => editGroup(null, people, groupEvents));
$("edit-group").addEventListener("click", () => editGroup(contactOf(current), people, groupEvents));

// Asks for a second click instead of a pop-up, because clearing cannot be undone.
$("clear").addEventListener("click", () => {
  const button = $("clear");
  if (!button.classList.contains("sure")) {
    button.classList.add("sure");
    $("status").textContent = "Click the bin again to clear this chat";
    setTimeout(() => {
      button.classList.remove("sure");
      drawStatus();
    }, 3000);
    return;
  }
  button.classList.remove("sure");
  stop(current);
  delete chats[current];
  save();
  changed(current);
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && current) {
    chatOf(current).unread = 0;
    save();
    drawContacts();
  }
});

$("texts-first").checked = localStorage.getItem("texts-first") !== "no";
$("texts-first").addEventListener("change", (event) => {
  localStorage.setItem("texts-first", event.target.checked ? "yes" : "no");
});

function drawRoutes() {
  const choices = [{ id: "", label: "Automatic", model: "the first one that can answer", configured: true }, ...routes];
  const saved = localStorage.getItem("route") ?? "";
  for (const r of choices) {
    const label = el("label");
    const radio = el("input");
    Object.assign(radio, { type: "radio", name: "route", value: r.id, disabled: !r.configured });
    radio.checked = r.configured && r.id === saved;
    label.append(radio, `${r.label} `, el("small", "", r.configured ? r.model : `needs ${r.key_env}`));
    $("routes").append(label);
  }
  if (!document.querySelector("#routes :checked")) document.querySelector("#routes input").checked = true;
  $("routes").addEventListener("change", () => localStorage.setItem("route", chosenRoute() ?? ""));
}

async function start() {
  const get = async (path) => (await fetch(path)).json();
  const [cast, status] = await Promise.all([get("/api/personalities"), get("/api/routes")]);
  people = cast.personalities;
  routes = status;
  drawRoutes();
  if (!people.length) throw new Error("There are no personalities to talk to.");
  const saved = localStorage.getItem("person");
  openChat((contactOf(saved) ?? people[0]).id, { focus: matchMedia("(min-width: 44.01rem)").matches });
  const notes = cast.problems.map((p) => `Skipped a personality. ${p}`);
  if (!routes.some((r) => r.configured && !r.local)) {
    notes.push("No API keys found, so only the model on this computer can answer. Save a key in Sentinel, then restart.");
  }
  for (const text of notes) log.prepend(el("p", "note", text));
}

start().catch((error) => {
  const offline = error instanceof TypeError;
  log.replaceChildren(
    el("p", "note", offline ? "The companion is not running. Start it, then reload this page." : error.message),
  );
});

// For features that live in their own file, such as voice calls.
export const chat = {
  contact: () => contactOf(current),
  // The people who can speak: everyone in a group, or just the one person.
  members: () => (contactOf(current)?.members ? membersOf(current) : [personOf(current)].filter(Boolean)),
  turns: () => (contactOf(current).members ? new Turns(membersOf(current), people) : null),
  answering: () => answering(current),
  portrait,
  route: chosenRoute,
  history: () => historyOf(current),
  // Adds one finished message to a chat, on the page and in what is saved. `by` is for groups.
  show(role, text, id = current, by = undefined) {
    clearTimeout(runOf(id).idle);
    chatOf(id).log.push({ role, text, at: Date.now(), by });
    save();
    changed(id, { arrived: true });
  },
  busy: () => Boolean(live[current]?.typing),
  isLocal: () => Boolean(routes.find((r) => r.id === chosenRoute())?.local),
  // Stops a reply being typed, and any message they were about to send first.
  hush() {
    stop(current);
    changed(current);
  },
};
