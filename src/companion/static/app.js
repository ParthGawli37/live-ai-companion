import { bondCards, celebrate } from "./bond-card.js";
import { COLOURS_FROM, Marks, PLACES, bestOf, bondOf, eraseBond, forServer, giveUpPlace, isLimited, isReal, learn, readMarks, resetBond, ringAt, titleOf } from "./bonds.js";
import { Lines, el, format, icon, onlyEmoji, plain } from "./format.js";
import { chooseFiles, fileBubble, saveFile, setUpFiles, shareFile, thumbnail, unseen } from "./file-view.js";
import { addressOf, cannotSee, documentsIn, fileOf, forgetFiles, isPicture, keepFile, keepSoon, makeFile, pictureFile, prepare, sizeOf, splitShared, takeIn, takeShared, toTakeIn } from "./files.js";
import { closeGallery, openGallery, toSave, toShare } from "./gallery.js";
import { deleteGroup, editGroup, groups } from "./groups.js";
import { addPictures, pictureCard, sendWaiting, startWaiting, turnPictures, withWaiting } from "./library.js";
import { CALM_FOR, HELPS_FOR, Lists, Thoughts, afterName, asksForHelp, asksToGoOn, asksToStop, freshStart, gap, isNote, most, saidBefore, tidy, tidyChats, typingFor } from "./manners.js";
import { PIN_FOR, askWhere, copyOf, findQuoted, pin, pinned, quoteOf, react, reactAs, reactionRow, signs, toHistory, trim, unsend, whoReacted } from "./messages.js";
import { redrawReactors, showReactors, summary } from "./reactors.js";
import { ahead } from "./ahead.js";
import { back, closeMenu, covered, go, iconButton, inSettings, openMenu, personRow, place, sure, toast } from "./panels.js";
import { mindCard, setPlaces, workOut, workOutAll } from "./agent.js";
import { deletePerson, drawDeleted, editPerson, originalPicture } from "./people.js";
import { dropOn } from "./picture.js";
import { eraseRewards, fillRewards, loadRewards, rewardCount, startRewards, together, waitingNote } from "./rewards.js";
import { drawMeeting, halt, inMeeting, isRunning, pause, planMeeting, setUpMeetings, youSaid } from "./meeting.js";
import { takeNews } from "./news.js";
import "./route-keys.js";
import { SHORTCUTS, me, notify, on } from "./settings.js";
import { draw as drawUpdates, postPicture, postSaved, showing, startStatus, statusFiles, statusPictures } from "./status.js";
import { Turns } from "./turns.js";
import { setUpVoices, voiceCard } from "./voices.js";
import { Recording, complete, forModel, forget, isMissing, isPlaying, length, makeVoice, preview, silence, takeVoice, transcribe, voiceBubble } from "./voice.js";

const $ = (id) => document.getElementById(id);
const APP = document.title;
const input = $("input");
const log = $("log");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const TOUCH = matchMedia("(hover: none) and (pointer: coarse)");
const ONLINE = Boolean(document.documentElement.dataset.online); // the online TalkVerse, not the one on a computer
const KEEP = 400; // messages kept per chat
const PICKS = "😂 🤣 😭 😅 😊 😍 🥰 😘 😎 🤔 🙄 😏 😬 😴 🤯 😡 🥺 😳 🤡 💀 👀 🔥 ✨ 💯 ❤️ 💔 👍 👎 👏 🙏 💪 🤝 🎉 🚀 ☕ 🍕 🫶 🤷 🤦 👋".split(" ");

let people = [];
let gone = []; // people who were deleted but can come back
let routes = [];
let current = null; // id of the open chat, or null when none is open
let lastKey = 0;
const chats = load();
takeNews("chats", chats, load);
const live = {}; // per chat: { timer, controller, typing } while a reply is on its way, `staged` files
const making = new Set(); // messages whose picture or document is being made now

// ---- Saved chats ----
// Each chat is { log: [{ role, text, at, voice, by, to, quote }], unread } and, when they apply,
// `draft` (text not sent yet), `colour` (of your messages), `pinned`, `favourite`, `marked` (as unread) and `kept`
// (listed though empty). `calm` is until when a group talks less, because you told them to slow down.
// `helping` is when you last asked for real help.
// In a group `by` is who spoke, `to` is who they answered and `quote` is { by, text } of an earlier message.
// A message with a picture or document has it in `file`; files.js says what that is.
// A message that answers a status update has what it said in `status`. messages.js says what else can be on one.

function load() {
  try {
    return tidyChats(JSON.parse(localStorage.getItem("chats")) ?? {});
  } catch {
    return {};
  }
}

function save() {
  for (const chat of Object.values(chats)) trim(chat.log, KEEP);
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
// Someone who spoke in a group and may have been deleted since. Without a file, the id has the name.
const speakerOf = (id) =>
  personOf(id) ?? gone.find((p) => p.id === id) ?? { id, name: id[0].toUpperCase() + id.slice(1) };
const nameOf = (id) => speakerOf(id).name;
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

// A colour of their own for each person.
const hueOf = (id) => [...id].reduce((hue, letter) => (hue * 31 + letter.codePointAt(0)) % 360, 7);

// Shows someone's picture, or their first letter when there is none.
function face(node, person) {
  node.style.setProperty("--hue", hueOf(person.id));
  node.textContent = person.name[0];
  node.dataset.ring = personOf(person.id) ? ringAt(person, levelWith(person.id)) : "";
  if (!person.picture) return;
  const picture = el("img");
  picture.alt = "";
  picture.addEventListener("error", () => { node.textContent = person.name[0]; });
  picture.src = person.picture;
  node.replaceChildren(picture);
}

// A link to another site, or plain text when there is no address.
function outside(text, address) {
  if (!/^https:/.test(address ?? "")) return text;
  const link = el("a", "", text);
  link.href = address;
  link.target = "_blank";
  link.rel = "noreferrer";
  return link;
}

function drawCredits() {
  const credited = [...people].sort(byName).flatMap((p) => [
    ...(p.picture_credit ? [{ name: p.name, picture_credit: p.picture_credit }] : []),
    ...(p.library?.pictures ?? []).filter(({ credit }) => credit).map(({ credit }) => ({ name: p.name, picture_credit: credit })),
    ...p.shots.map(({ credit }) => ({ name: `${p.name}, on a card`, picture_credit: credit })),
  ]);
  $("credits").hidden = !credited.length;
  $("credits").querySelector("ul").replaceChildren(
    ...credited.map((p) => {
      const { title, author, license, license_link, link } = p.picture_credit;
      const item = el("li", "", `${p.name}: `);
      item.append(outside(title, link), ` by ${author}, `, outside(license, license_link), ", cropped");
      return item;
    }),
  );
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

// What someone is busy with. In a group `typing` can hold who it is.
function doing(id) {
  const what = live[id].recording ? "recording a voice message…" : live[id].opening ? "opening your file…" : "typing…";
  return live[id].typing === true ? what : `${nameOf(live[id].typing)} is ${what}`;
}

// In a group nobody shows as typing until it is known who.
const isDoing = (id) => {
  const run = live[id];
  return Boolean(run?.typing && (run.typing !== true || run.recording || run.opening || !contactOf(id)?.members));
};

const unreadOf = (id) => chats[id]?.unread || (chats[id]?.marked ? 1 : 0);
const when = (at) => (day(at) === "Today" ? clock(at) : day(at));

// Like any messenger, the list has the chats you started. Everyone else is under New chat.
function isListed(contact) {
  const saved = chats[contact.id];
  return Boolean(contact.members || saved?.log.length || saved?.draft || saved?.pinned || saved?.kept);
}

// One tick when it was sent, two when it was delivered, coloured once they have seen it.
function ticks(id, index) {
  const run = live[id];
  const answered = chatOf(id).log.slice(index + 1).some((m) => m.role === "assistant");
  const name = !answered && run?.problem ? "tick" : "ticks";
  return icon(name, `ticks${answered || run?.typing ? " seen" : ""}`);
}

function lastLine(p) {
  const line = el("span", "last");
  const saved = chats[p.id];
  const last = saved?.log.at(-1);
  if (isDoing(p.id)) {
    line.classList.add("busy");
    line.append(doing(p.id));
  } else if (saved?.draft && p.id !== current) {
    line.append(el("b", "", "Draft: "), saved.draft);
  } else if (last) {
    if (last.role === "user") line.append(ticks(p.id, saved.log.length - 1));
    line.append((last.by ? `${nameOf(last.by)}: ` : "") + preview(last));
  } else {
    line.append(p.members ? membersOf(p.id).map((m) => m.name).join(", ") : p.summary);
  }
  return line;
}

function chatRow(p) {
  const saved = chats[p.id];
  const last = saved?.log.at(-1);
  const signs = el("span", "signs");
  if (saved?.pinned) signs.append(icon("pin"));
  if (saved?.unread) signs.append(el("span", "badge", String(saved.unread)));
  else if (saved?.marked) signs.append(el("span", "badge dot"));
  const row = personRow(portrait, p, lastLine(p), signs);
  if (last) row.append(timeTag(last.at, when(last.at)));
  if (unreadOf(p.id)) row.classList.add("unread");
  row.dataset.person = p.id;
  row.setAttribute("aria-current", String(p.id === current));
  row.addEventListener("click", () => openChat(p.id));
  const holder = el("div", "row");
  const more = iconButton("down", `Menu for ${p.name}`, (event) => openMenu(event.currentTarget, chatMenu(p)));
  more.classList.add("more");
  holder.append(row, more);
  holder.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    // The menu key has no place on the screen, so the menu opens at the row.
    openMenu(event.clientX ? event : row, chatMenu(p));
  });
  return holder;
}

const known = (p) =>
  [p, ...membersOf(p.id)].map((x) => `${x.name} ${x.inspired_by ?? ""} ${x.character_from ?? ""}`).join(" ").toLowerCase();
const byName = (a, b) => a.name.localeCompare(b.name);

// The words of a message that a search looks in. A document is also found by its name.
const findable = ({ text, file }) => (file && file.kind !== "picture" ? `${file.name} ${plain(text)}` : plain(text));

// Messages that contain some text, newest first, as [contact, message, place in the chat].
function findMessages(wanted, among, most) {
  return among
    .flatMap((p) => (chats[p.id]?.log ?? []).map((message, i) => [p, message, i]))
    .filter(([, message]) => findable(message).toLowerCase().includes(wanted))
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, most);
}

function drawContacts() {
  const wanted = $("search").value.trim().toLowerCase();
  const filter = document.querySelector("#filters [aria-pressed=true]").dataset.filter;
  const latest = (p) => chats[p.id]?.log.at(-1)?.at ?? p.made ?? 0;
  const everyone = [...groups, ...people];
  const wants = {
    all: () => true,
    unread: (p) => unreadOf(p.id) > 0 || p.id === current,
    favourites: (p) => chats[p.id]?.favourite,
    groups: (p) => p.members,
  }[filter];
  const listed = everyone
    .filter((p) => (isListed(p) || (filter === "favourites" && chats[p.id]?.favourite)) && known(p).includes(wanted))
    .filter((p) => wanted || wants(p))
    .sort((a, b) => Boolean(chats[b.id]?.pinned) - Boolean(chats[a.id]?.pinned) || latest(b) - latest(a));
  const nodes = listed.map(chatRow);
  $("filters").hidden = Boolean(wanted);
  if (wanted) {
    if (nodes.length) nodes.unshift(el("h2", "label", "Chats"));
    const others = people.filter((p) => !isListed(p) && known(p).includes(wanted)).sort(byName);
    if (others.length) nodes.push(el("h2", "label", "Contacts"), ...others.map((p) => contactRow(p, openChat)));
    const messages = findMessages(wanted, everyone, 30);
    if (messages.length) nodes.push(el("h2", "label", "Messages"));
    for (const [p, message, i] of messages) {
      const row = el("button", "result");
      row.type = "button";
      row.append(el("strong", "", p.name), timeTag(message.at, when(message.at)), around(findable(message), wanted));
      row.addEventListener("click", () => {
        openChat(p.id);
        jumpTo(i);
      });
      nodes.push(row);
    }
    if (!nodes.length) nodes.push(el("p", "empty", "No chats, contacts or messages found"));
  } else if (!nodes.length) {
    const empty = el("div", "empty");
    const texts = { all: "No chats yet", unread: "No unread chats", favourites: "No favourites yet", groups: "No groups yet" };
    const [label, act] = filter === "groups" ? ["New group", newGroup] : ["New chat", () => newChat()];
    const button = el("button", "main", label);
    button.type = "button";
    button.addEventListener("click", act);
    empty.append(el("p", "", texts[filter]), button);
    nodes.push(empty);
  } else if (filter === "all") {
    const all = el("button", "all-contacts", `See all ${people.length} contacts`);
    all.type = "button";
    all.addEventListener("click", () => newChat());
    nodes.push(all);
  }
  const focused = document.activeElement?.closest("#contacts") && document.activeElement.dataset.person;
  $("contacts").replaceChildren(...nodes);
  noteOpen();
  if (focused) $("contacts").querySelector(`[data-person="${CSS.escape(focused)}"]`)?.focus();
  const unread = everyone.reduce((sum, p) => sum + unreadOf(p.id), 0);
  document.title = unread ? `(${unread}) ${APP}` : APP;
  $("unread-total").hidden = !unread;
  $("unread-total").textContent = unread;
}

// The part of a long message around the words that were searched for, with those words in bold.
function around(text, wanted) {
  const line = el("span", "last");
  const at = text.toLowerCase().indexOf(wanted);
  const from = Math.max(0, at - 25);
  line.append((from ? "…" : "") + text.slice(from, at), el("b", "", text.slice(at, at + wanted.length)));
  line.append(text.slice(at + wanted.length, at + 160));
  return line;
}

const contactRow = (p, pick) => {
  const row = personRow(face, p, p.summary);
  row.addEventListener("click", () => pick(p.id));
  return row;
};

// ---- New chat ----

let picking = null; // what happens to the contact picked under New chat

function drawPeople() {
  const wanted = $("people-search").value.trim().toLowerCase();
  const shown = people.filter((p) => known(p).includes(wanted)).sort(byName);
  $("people-list").replaceChildren(
    ...(shown.length ? shown.map((p) => contactRow(p, picking)) : [el("p", "empty", "Nobody found")]),
  );
}

function newChat(toCall = false) {
  picking = toCall ? startCall : openChat;
  $("new-chat-title").textContent = toCall ? "New call" : "New chat";
  $("new-choices").hidden = toCall;
  $("people-search").value = "";
  drawPeople();
  go("new-chat");
  $("people-search").focus();
}

function newGroup() {
  if (place() !== "new-chat") newChat();
  editGroup(null, [...people].sort(byName), groupEvents);
}

// ---- Calls ----

// The latest calls, newest first, as { id, at, ms }. A call that never connected has ms 0.
function loadCalls() {
  try {
    return JSON.parse(localStorage.getItem("calls")) ?? [];
  } catch {
    return [];
  }
}
const calls = loadCalls();
takeNews("calls", calls, loadCalls);

function drawCalls() {
  const shown = calls.filter((c) => contactOf(c.id));
  $("call-list").replaceChildren(
    ...shown.map((c) => {
      const p = contactOf(c.id);
      const line = el("span", "last", c.ms ? `${when(c.at)}, ${length(c.ms / 1000)}` : `${when(c.at)}, not connected`);
      const row = personRow(portrait, p, line);
      row.addEventListener("click", () => openChat(p.id));
      const holder = el("div", "row calls");
      holder.append(row, iconButton("phone", `Call ${p.name}`, () => startCall(p.id)));
      return holder;
    }),
  );
  if (!shown.length) $("call-list").append(el("p", "empty", "No calls yet"));
}

function startCall(id) {
  openChat(id);
  $("call").click();
}

// ---- Open chat ----

const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 150;
const toBottom = () => log.scrollTo(0, log.scrollHeight);

// The picture and name above what someone says in a group.
function speaker(id) {
  const picture = el("span", "avatar");
  picture.setAttribute("aria-hidden", "true");
  const name = el("strong", "speaker", nameOf(id));
  face(picture, speakerOf(id));
  name.style.setProperty("--hue", hueOf(id));
  return [picture, name];
}

function bubble(message, previous, index) {
  const mine = message.role === "user";
  const node = el("div", `bubble ${mine ? "mine" : "theirs"}`);
  if (previous?.role !== message.role || previous.by !== message.by) {
    node.classList.add("first");
    if (message.by) node.append(...speaker(message.by));
  }
  if (message.forwarded) {
    const label = el("span", "forwarded");
    label.append(icon("sent-on"), "Forwarded");
    node.append(label);
  }
  if (message.notes || message.talk) {
    node.classList.add("special");
    node.append(el("strong", "special-title", message.notes ? `Notes of the ${message.notes.toLowerCase()}` : message.talk));
  }
  if (message.quote) node.append(quoted(message.quote, () => findQuoted(chatOf(current).log, message.quote)));
  if (message.status) {
    const post = el("div", "quoted");
    post.append(el("strong", "", `${contactOf(current).name} · Status`), el("span", "", message.status));
    node.append(post);
  }
  if (message.deleted) {
    node.classList.add("gone");
    node.append(preview(message));
  } else if (message.voice) {
    const chat = current;
    node.append(voiceBubble(message, () => completeVoice(chat, message)));
  } else if (message.file) {
    const chat = current;
    node.append(fileBubble(message, { busy: making.has(message), again: () => make(chat, message), open: () => openPictures(message) }));
    if (message.role === "user" && message.file.kind === "picture" && message.file.unread) {
      node.append(unseen(message.file, making.has(message), () => lookAgain(chat, message)));
    }
    if (message.text) {
      const caption = el("span", "caption");
      format(message.text, caption);
      node.append(caption);
    }
  } else {
    if (onlyEmoji(message.text)) node.classList.add("big");
    format(message.text, node);
  }
  const time = timeTag(message.at);
  time.prepend(...signs(message));
  if (mine) time.append(ticks(current, index));
  node.append(time);
  node.dataset.index = index;
  const more = iconButton("down", "Message menu", (event) => openMessageMenu(event.currentTarget, message));
  more.classList.add("more");
  node.append(more);
  node.addEventListener("contextmenu", (event) => {
    // Selected words and links keep the browser's own menu.
    if (!getSelection().isCollapsed || event.target.closest("a")) return;
    event.preventDefault();
    openMessageMenu(event.clientX ? event : more, message);
  });
  if (message.deleted) return node;
  const toReact = (event) => openMenu(event.currentTarget, [], reactions(message));
  const smile = iconButton("smile", "React", toReact);
  smile.classList.add("smile");
  node.append(smile);
  node.addEventListener("dblclick", (event) => {
    if (event.target.closest("button, a, video, audio, .voice")) return;
    getSelection().removeAllRanges();
    replyTo(message);
  });
  const given = reactorsOf(message);
  if (given.length) {
    const pill = el("button", "reaction", summary(given));
    pill.type = "button";
    pill.ariaLabel = `Reactions: ${pill.textContent}. See who reacted`;
    pill.addEventListener("click", () => seeReactors(pill, message));
    node.classList.add("reacted");
    node.append(pill);
  }
  return node;
}

// The message that another one answers. Clicking it goes there while it is still in the chat.
function quoted({ by, text }, find = null) {
  const node = el(find && find() >= 0 ? "button" : "blockquote", "quote");
  const name = el("strong", "speaker", by ? nameOf(by) : "You");
  if (by) name.style.setProperty("--hue", hueOf(by));
  node.append(name, el("span", "", text));
  if (node.tagName === "BUTTON") {
    node.type = "button";
    node.addEventListener("click", () => jumpTo(find()));
  }
  return node;
}

// Said once at the top of every chat, where messengers say how a chat is protected.
const isAI = (p) =>
  p.members
    ? "Everyone in this group is an AI. Your messages go to the service chosen in Settings, under Replies."
    : `${p.name} is an AI. Your messages go to the service chosen in Settings, under Replies.`;

// In a chat with one person, only that person can have reacted to you.
const reactorsOf = (message) => whoReacted(message, contactOf(current).members ? null : current);

const seeReactors = (pill, message) =>
  showReactors(pill, {
    // Nothing once the message is gone or another chat is open.
    given: () => (current && chatOf(current).log.includes(message) ? reactorsOf(message) : []),
    draw: (picture, id) => face(picture, speakerOf(id)),
    name: nameOf,
    takeBack() {
      delete message.yours;
      keep();
    },
  });

const reactions = (message) =>
  reactionRow(message, PICKS, (emoji) => {
    closeMenu();
    react(message, emoji);
    keep();
  });

const openMessageMenu = (at, message) =>
  openMenu(at, messageMenu(message, at), message.deleted ? null : reactions(message));

// Saves and shows a change to a message of the open chat.
function keep() {
  save();
  if (!current) return;
  changed(current);
  drawStarred();
  if (drawer === "starred") drawFound();
}

function messageMenu(message, at) {
  const mine = message.role === "user";
  const isPinned = message.pin?.until > Date.now();
  if (message.deleted) return [["Delete", () => deleteMessage(message), true]];
  return [
    ["Reply", () => replyTo(message)],
    message.text && ["Copy", () => navigator.clipboard.writeText(message.text).then(() => toast("Message copied"))],
    message.file?.id && ["Save", () => saveFile(message.file)],
    message.file?.id && ["Share to another app", () => shareFile(message.file, message.text)],
    mine && message.text && !message.voice && !message.forwarded && ["Edit", () => startEditing(message)],
    (!message.file || message.file.id) && ["Forward", () => forward(message)],
    isPinned
      ? ["Unpin", () => unpin(message)]
      : ["Pin", () => openMenu(at, PIN_FOR.map(([label, ms]) => [`Pin for ${label}`, () => {
          pin(chatOf(current).log, message, ms);
          keep();
        }]))],
    [message.starred ? "Unstar" : "Star", () => star(message)],
    ["Delete", () => deleteMessage(message), true],
  ];
}

// ---- Pictures over the whole screen ----

const isPhoto = (message) => message.file?.id && message.file.kind === "picture" && !message.deleted;
// To the chat, from a picture that was opened there or on the contact page.
function toChat() {
  closeGallery();
  if (drawer && matchMedia(NARROW).matches) closeDrawer();
}

// Opens a picture of the open chat. The others of the chat are next to it.
function openPictures(message) {
  const chat = current;
  const photo = (one) => {
    const { file, text } = one;
    return {
      key: file.id, name: one.role === "user" ? "You" : nameOf(one.by ?? chat), about: `${day(one.at)}, ${clock(one.at)}`, text,
      address: () => addressOf(file), soon: file.tiny, width: file.width, height: file.height,
      tools: [
        ["star", one.starred ? "Unstar" : "Star", () => star(one), one.starred],
        ["sent-on", "Forward", () => (closeGallery(), forward(one))],
      ],
      buttons: [["reply", "Reply", () => (toChat(), replyTo(one))]],
      menu: [
        ["Show in chat", () => (toChat(), jumpTo(chatOf(chat).log.indexOf(one)))],
        toSave(() => addressOf(file).catch(() => null), file.name),
        toShare(() => fileOf(file).catch(() => null), file.name, text),
        ["Delete", () => deleteMessage(one), true],
      ],
    };
  };
  openGallery(() => chatOf(chat).log.filter(isPhoto).map(photo), message.file.id);
}

// Sends a picture that is saved for someone to a chat, as a photo from you.
async function forwardPicture(address, name) {
  closeGallery();
  try {
    const blob = await (await fetch(address)).blob();
    const { blob: smaller, file } = await prepare(new File([blob], name, { type: blob.type }));
    file.id = await keepFile(smaller);
    await forward({ role: "user", text: "", file });
  } catch {
    toast("That picture is not on this device yet. Try again when you have signal.");
  }
}

// The profile picture on its own.
function openProfile(p) {
  const name = `${p.name}.jpg`;
  const blob = async () => (await fetch(p.picture)).blob();
  openGallery(() => [{
    key: p.id, name: p.name, about: "Profile picture", address: async () => p.picture,
    buttons: [["camera", "Change picture", () => (closeGallery(), choosePicture(p))]],
    menu: [toSave(async () => p.picture, name), toShare(() => blob().catch(() => null), name)],
  }], p.id);
}

function star(message) {
  if (message.starred) delete message.starred;
  else message.starred = true;
  keep();
}

async function deleteMessage(message) {
  const id = current;
  const both = message.role === "user" && !message.deleted;
  const answer = await sure(
    "Delete message?",
    both
      ? "Delete for everyone leaves a note that you deleted something. Delete for me removes it without a trace. Anything they noted about you stays on their contact page."
      : "It is removed from this chat. Anything they noted about you stays on their contact page.",
    both ? "Delete for everyone" : "Delete",
    both ? "Delete for me" : "",
  );
  if (!answer) return;
  if (editing === message) stopEditing();
  if (runOf(id).quote?.at === message.at) replyTo(null, id);
  const { log: messages } = chatOf(id);
  // An answer on its way was written for this message, so it stops too.
  const cut = message.role === "user" && live[id]?.typing;
  if (cut) stop(id);
  if (both && answer === true) unsend(message);
  else if (messages.includes(message)) messages.splice(messages.indexOf(message), 1);
  chatOf(id).kept = true;
  tidySounds();
  save();
  changed(id);
  drawStarred();
  if (drawer === "starred") drawFound();
  // Something else you wrote may still wait for that answer.
  if (cut && waiting(id).some((m) => !m.deleted)) answerSoon(id);
}

// What you wrote since they last answered.
const waiting = (id) => {
  const { log: messages } = chatOf(id);
  return messages.slice(messages.findLastIndex((m) => m.role === "assistant") + 1);
};

async function forward(message) {
  const latest = (p) => chats[p.id]?.log.at(-1)?.at ?? 0;
  const to = await askWhere([...groups, ...people].sort((a, b) => latest(b) - latest(a) || byName(a, b)), portrait, known);
  if (!to.length) return;
  if (to.length === 1) openChat(to[0]);
  for (const id of to) send(message.text, { ...copyOf(message), id });
  toast(to.length === 1 ? "Message forwarded" : `Message forwarded to ${to.length} chats`);
}

// ---- Replying to a message and editing one ----

let editing = null; // the message being edited
let setAside = ""; // what was in the box before that

function drawAttached() {
  const quote = runOf(current).quote;
  $("attached").hidden = !editing && !quote;
  $("send").ariaLabel = editing ? "Save the message" : "Send";
  if (editing) {
    const node = el("div", "quote");
    node.append(el("strong", "", "Edit message"), el("span", "", editing.text));
    $("attached-to").replaceChildren(node);
  } else if (quote) {
    $("attached-to").replaceChildren(quoted(quote));
  }
}

// Shows what the next message answers. Without a message it answers none.
function replyTo(message, id = current) {
  stopEditing();
  if (message) runOf(id).quote = quoteOf(message, id);
  else delete runOf(id).quote;
  if (id !== current) return;
  drawAttached();
  if (message) input.focus();
}

function takeQuote(id) {
  const { quote } = runOf(id);
  if (quote) replyTo(null, id);
  return quote;
}

function startEditing(message) {
  if (!editing) setAside = input.value;
  editing = message;
  input.value = message.text;
  resize();
  drawAttached();
  input.focus();
}

function stopEditing() {
  if (!editing) return;
  editing = null;
  input.value = setAside;
  resize();
  drawAttached();
}

function saveEdit(text) {
  const message = editing;
  const id = current;
  stopEditing();
  if (!text || text === message.text) return;
  Object.assign(message, { text, edited: true });
  keep();
  // One they have not answered yet gets an answer to the new words.
  if (waiting(id).includes(message)) {
    stop(id);
    changed(id);
    answerSoon(id);
  }
}

$("attached-off").addEventListener("click", () => {
  if (editing) stopEditing();
  else replyTo(null);
  input.focus();
});

// ---- Pinned messages ----

let shownPin = 0; // which of the pinned messages the bar shows

function drawPins() {
  const { log: messages } = chatOf(current);
  const all = pinned(messages);
  shownPin = all.length ? shownPin % all.length : 0;
  $("pins").hidden = !all.length;
  if (!all.length) return;
  const message = all[shownPin];
  const who = message.role === "user" ? "You" : nameOf(message.by ?? current);
  $("pins-text").textContent = `${who}: ${preview(message)}`;
  $("pins-count").textContent = all.length > 1 ? `${shownPin + 1} of ${all.length}` : "";
}

function unpin(message) {
  delete message.pin;
  keep();
}

$("pins-go").addEventListener("click", () => {
  const { log: messages } = chatOf(current);
  const message = pinned(messages)[shownPin];
  if (message) jumpTo(messages.indexOf(message));
  shownPin += 1; // the next click goes to the next one
  drawPins();
});
$("pins-off").addEventListener("click", () => {
  const message = pinned(chatOf(current).log)[shownPin];
  if (message) unpin(message);
});

// ---- Starred messages ----

// A message in a list. Clicking it opens it in its chat.
function starredRow([p, message], withChat) {
  const row = el("button", "result");
  row.type = "button";
  const who = message.role === "user" ? "You" : nameOf(message.by ?? p.id);
  const where = p.members ? ` in ${p.name}` : message.role === "user" ? ` to ${p.name}` : "";
  row.append(el("strong", "", who + (withChat ? where : "")), timeTag(message.at, when(message.at)), el("span", "last", preview(message)));
  row.addEventListener("click", () => {
    if (current !== p.id || inSettings()) openChat(p.id);
    if (matchMedia(NARROW).matches) {
      closeDrawer();
      document.body.classList.add("in-chat");
    }
    jumpTo(chatOf(p.id).log.indexOf(message));
  });
  return row;
}

const starredIn = (contacts) =>
  contacts
    .flatMap((p) => (chats[p.id]?.log ?? []).filter((m) => m.starred).map((m) => [p, m]))
    .sort((a, b) => b[1].at - a[1].at);
const noStars = () => el("p", "empty", "No starred messages. Open the menu of a message and choose Star to keep it here.");

function drawStarred() {
  const all = starredIn([...groups, ...people]);
  $("starred-list").replaceChildren(...(all.length ? all.map((one) => starredRow(one, true)) : [noStars()]));
}
$("starred").addEventListener("shown", drawStarred);

// Scrolls to a message found by searching and lights it up for a moment.
function jumpTo(index) {
  if (index < 0) return;
  const node = log.querySelector(`[data-index="${index}"]`);
  node?.scrollIntoView({ block: "center" });
  node?.classList.add("found");
  setTimeout(() => node?.classList.remove("found"), 1600);
}

function drawChat() {
  const messages = chatOf(current).log;
  log.classList.toggle("group", Boolean(contactOf(current).members));
  const nodes = [el("p", "about", isAI(contactOf(current)))];
  messages.forEach((message, i) => {
    const previous = messages[i - 1];
    if (!previous || day(previous.at) !== day(message.at)) nodes.push(el("p", "day", day(message.at)));
    nodes.push(bubble(message, previous, i));
  });
  const run = live[current];
  if (isDoing(current)) {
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
  const rewards = !run?.typing && waitingNote(personOf(current) ? [current] : membersOf(current).map((p) => p.id));
  if (rewards) nodes.push(rewards);
  log.replaceChildren(...nodes);
  drawPins();
  drawMeeting();
  drawStatus();
}

// What a contact is, in one line.
function describe(p) {
  if (p.members) return `AI group: ${[...membersOf(p.id).map((m) => m.name), "you"].join(", ")}`;
  if (!p.inspired_by) return p.age ? `AI character, ${p.age}` : "AI companion";
  return `AI inspired by ${p.inspired_by}${p.character_from ? `, a character from ${p.character_from}` : ""}`;
}

function drawStatus() {
  if (!current) return;
  const busy = isDoing(current);
  const p = contactOf(current);
  const level = p.members ? 0 : levelWith(p.id);
  $("status").textContent = busy ? doing(current) : describe(p);
  $("level").hidden = !level;
  const legendary = level === 10 && isReal(p);
  $("level").textContent = legendary ? "★ Legendary" : `Lv ${level}`;
  $("level").classList.toggle("legendary", legendary);
  $("level").title = level ? `Level ${level}: ${titleOf(p, level)}` : "";
  document.body.dataset.colour = level >= COLOURS_FROM ? (chats[p.id]?.colour ?? "") : "";
  $("status").classList.toggle("busy", busy);
}

// Redraws whatever a change to chat `id` touches.
function changed(id, { arrived = false } = {}) {
  if (id === current) {
    const follow = nearBottom();
    drawChat();
    if (arrived) [...log.querySelectorAll(".bubble:not(.typing)")].at(-1)?.classList.add("new");
    if (follow || arrived) toBottom();
  }
  redrawReactors();
  drawContacts();
}

// Keeps what was typed but not sent with the chat it was meant for.
function keepDraft() {
  if (!current) return;
  stopEditing();
  const draft = input.value.trim();
  if (draft) chatOf(current).draft = draft;
  else delete chats[current]?.draft;
}

function openChat(id, { focus = true } = {}) {
  const p = contactOf(id);
  clearTimeout(live[current]?.idle);
  if (id !== current) {
    keepDraft();
    current = id;
    closeDrawer();
    input.value = chatOf(id).draft ?? "";
    shownPin = 0;
    drawAttached();
    drawStaged();
  }
  $("search").value = "";
  if (inSettings() || ["new-chat", "person", "group"].includes(place())) go("chats", { focus: false });
  document.body.classList.add("open");
  document.body.classList.toggle("in-chat", focus);
  resize(); // only now, because a hidden box has no height
  portrait($("avatar"), p);
  $("call").ariaLabel = $("call").title = p.members ? "Group call" : "Voice call";
  $("open-info").title = p.members ? "Group info" : "Contact info";
  $("name").textContent = p.name;
  chatOf(id).unread = 0;
  delete chatOf(id).marked;
  save();
  drawChat();
  drawContacts();
  toBottom();
  if (focus && !TOUCH.matches) input.focus(); // on a phone the keyboard would cover the chat
  // Someone who opens an empty chat and lingers gets a first message.
  if (!chatOf(id).log.length) textFirst(id, "open", 4000);
}

function closeChat() {
  clearTimeout(live[current]?.idle);
  keepDraft();
  save();
  current = null;
  input.value = "";
  closeDrawer();
  document.body.classList.remove("open", "in-chat");
  log.replaceChildren();
  drawContacts();
}

// ---- Replies ----

// The text of a message as the model sees it. In a group each line says who is speaking.
const historyOf = (id, words = forModel) => toHistory(chatOf(id).log, { id, name: nameOf, words });

// Tells the server who should answer.
const saidIn = ({ text, photo, file }) =>
  file ? `${text} (with a drawing you made: ${file.about.slice(0, 100)}…)`.slice(0, 280) : (photo ? `a photo, captioned: ${text || "(nothing)"}`.slice(0, 280) : text);

function answering(id) {
  const { name, members } = contactOf(id);
  const them = members ? { group: membersOf(id).map((p) => p.id), group_name: name } : { personality: id, posted: showing(id).slice(-5).map(saidIn), together: together(id) };
  const bonds = Object.fromEntries((members ? them.group : [id]).map((one) => [one, forServer(one, timesOf(one))]));
  return { ...them, your_name: me.name, bonds };
}

// ---- Relationships ----

// When you wrote to someone, oldest first.
const timesOf = (id) => (chats[id]?.log ?? []).filter((m) => m.role === "user").map((m) => m.at);

// Who holds one of the few places at the last level that `person` could have.
const holders = (person) =>
  isLimited(person) ? people.filter((p) => p.top_level === person.top_level && levelWith(p.id) === 10) : [];
const isFull = (person) => holders(person).filter((p) => p.id !== person.id).length >= PLACES;

const levelWith = (id) => bondOf(id, timesOf(id)).level;

// What you said since they last answered. A forwarded message is not something you said.
const newWords = (id) => waiting(id).filter((m) => m.text && !m.forwarded).map((m) => m.text).join("\n");

// What you and someone said to each other, their lines in groups included, oldest first.
const wordsWith = (id) =>
  [...groups.filter((g) => g.members.includes(id)).map((g) => g.id), id].flatMap((chat) =>
    (chats[chat]?.log ?? [])
      .filter((m) => m.text && !m.forwarded && (m.role === "user" || !m.by || m.by === id))
      .map(({ role, text, reaction, reactions }) => ({ mine: role === "user", text, reaction: reaction || reactions?.length })),
  );

// Moves the relationships after a reply. `found` are its hidden lines and `spoke` the ids of who spoke.
function settle(id, found, spoke, said) {
  const { members } = contactOf(id) ?? {};
  const those = members ? membersOf(id) : [personOf(id)].filter(Boolean);
  const read = readMarks(found, those);
  const raised = [];
  for (const p of those) {
    if (!read.has(p.id) && !spoke.has(p.id)) continue;
    const before = levelWith(p.id);
    const level = learn(p.id, { ...read.get(p.id), said, times: timesOf(p.id), person: p, full: isFull(p) });
    if (level !== null) document.dispatchEvent(new CustomEvent("level", { detail: { person: p, level, before } }));
    if (level > before) raised.push([p, level]);
    else if (level !== null) toast(`You and ${p.name} dropped to level ${level}: ${titleOf(p, level)}`);
  }
  // Several at once in a group get one short line, not a pop-up each.
  if (raised.length === 1) celebrate(...raised[0], face);
  else if (raised.length) toast(`New level with ${raised.map(([p]) => p.name).join(", ")}`);
  if (current) portrait($("avatar"), contactOf(current));
  drawStatus();
  if (drawer === "info") moveBond?.();
}

const chosenRoute = () => document.querySelector("#routes input:checked")?.value || null;
const staysLocal = () => Boolean(routes.find((r) => r.id === chosenRoute())?.local);
setUpVoices(staysLocal);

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
  halt(id);
  const run = runOf(id);
  clearTimeout(run.timer);
  clearTimeout(run.idle);
  run.controller?.abort();
  run.controller = null;
  run.typing = false;
  run.recording = run.opening = false;
  run.problem = "";
}

function send(text, { id = current, voice, file, status, quote, forwarded } = {}) {
  // A new message interrupts a reply in progress. What already arrived stays, and the next reply
  // takes everything into account, as it would with a person.
  stop(id);
  chatOf(id).log.push({
    role: "user", text, at: Date.now(),
    ...(voice && { voice }), ...(file && { file }), ...(status && { status }), ...(quote && { quote }), ...(forwarded && { forwarded }),
  });
  save();
  changed(id, { arrived: true });
  answerSoon(id);
}

// Waits a moment in case another message follows straight away.
function answerSoon(id) {
  runOf(id).timer = setTimeout(() => {
    const stillTyping = id === current && input.value.trim() && Date.now() - lastKey < 2000;
    if (stillTyping) answerSoon(id);
    else if (inMeeting(id)) {
      if (asksToStop(chatOf(id).log.at(-1)?.text, membersOf(id).map((p) => p.name))) pause(id);
      else youSaid(id);
    }
    else reply(id);
  }, 500);
}

// You told a group to stop. One of them gives a thumbs up, and then they wait for you.
function calmDown(id) {
  const chat = chatOf(id);
  const by = chat.log.findLast((m) => m.role === "assistant" && m.by)?.by;
  const asked = chat.log.findLast((m) => m.role === "user" && !m.deleted);
  if (asked && by) reactAs(asked, by, "👍");
  chat.calm = Date.now() + CALM_FOR;
  stop(id);
  save();
  changed(id);
}

// The model marks an emoji reaction to the last message as [react 😂].
const REACT = /^\[react\s+(\p{RGI_Emoji})\]\s*/v;

// Writes down the voice messages, and looks at the files, that came in since the last reply.
async function hear(id, signal) {
  const chat = chatOf(id);
  const run = runOf(id);
  const since = chat.log.findLastIndex((m) => m.role === "assistant") + 1;
  for (const message of toTakeIn(chat.log)) {
    run.opening = true;
    changed(id);
    await takeIn(message, { route: chosenRoute(), local: staysLocal(), signal });
    run.opening = false;
    changed(id);
  }
  for (const message of chat.log.slice(since)) {
    if (!message.voice || message.text) continue;
    try {
      message.text = await transcribe(message.voice, signal);
    } catch (error) {
      // An older one is let go, so that it cannot block the chat.
      if (signal.aborted || message === chat.log.at(-1)) throw error;
    }
  }
  save();
}

// Looks once more at a picture that they could not see.
async function lookAgain(id, message) {
  if (making.has(message)) return;
  making.add(message);
  changed(id);
  await takeIn(message, { route: chosenRoute(), local: staysLocal() });
  making.delete(message);
  save();
  changed(id);
  if (message.file?.unread) toast("They still can't see it");
  else if (message.file) {
    // Lets whoever is typing finish first. If you write meanwhile, that answer covers the picture too.
    const last = chatOf(id).log.findLast((m) => m.role === "user");
    while (runOf(id).typing) await sleep(400);
    if (!inMeeting(id) && last === chatOf(id).log.findLast((m) => m.role === "user")) reply(id, "seen");
  }
}

const MOST_FILES = 3; // in one reply, as each one takes a request or two

// Makes the picture or document that a message is about. This goes on when you write something else.
// One that nobody asked for goes away quietly when it fails.
async function make(id, message, quiet = false) {
  if (making.has(message)) return;
  making.add(message);
  delete message.file.failed;
  changed(id);
  const { log: messages } = chatOf(id);
  const { kind, name, about } = message.file;
  try {
    const before = messages.slice(0, messages.indexOf(message));
    const file = await makeFile({ kind, name, about }, {
      personality: message.by ?? id,
      route: chosenRoute(),
      messages: toHistory(before.slice(-40), { id, name: nameOf, words: forModel }),
      files: await documentsIn(before, about),
    });
    // It may have been deleted in the meantime.
    if (message.file) message.file = file;
  } catch (error) {
    if (quiet) messages.splice(messages.indexOf(message), messages.includes(message) ? 1 : 0);
    else if (message.file) message.file.failed = error instanceof TypeError ? "There was no connection." : error.message;
  }
  making.delete(message);
  save();
  changed(id);
}

setUpMeetings({
  chat: (id) => chats[id],
  contact: contactOf,
  members: membersOf,
  people: () => [...people].sort(byName),
  person: speakerOf,
  name: nameOf,
  current: () => current,
  draw: face,
  hear,
  say(id, message) {
    chatOf(id).log.push({ ...message, at: Date.now() });
    if (id !== current || document.hidden || inSettings()) chatOf(id).unread += 1;
    save();
    changed(id, { arrived: true });
    const { name, picture } = contactOf(id);
    notify(name, (message.by ? `${nameOf(message.by)}: ` : "") + preview(message), picture, () => openChat(id));
  },
  typing(id, who) {
    runOf(id).typing = who;
    changed(id);
  },
  voice: makeVoice,
  save,
  writing: (id) => Boolean(recording) || (id === current && input.value.trim() && Date.now() - lastKey < 15_000),
  route: chosenRoute,
  isLocal: staysLocal,
  open: openChat,
  yourName: () => me.name,
});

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

  const spoke = new Set();
  const startedAt = Date.now();
  let shownAt = 0;
  let sent = 0;
  let limit = Infinity; // how many messages this answer may have
  let calm = false;
  let help = false; // you asked for real help, so the answers may be longer
  let voiceNext = null; // the turn where [voice] came alone, so its words are on the next line
  let pictureNext = null; // the same for [picture]
  let files = 0; // sent in this reply
  const showWho = (by) => {
    if (!by) return;
    run.typing = by;
    changed(id);
  };
  async function deliver(written) {
    const line = afterName(written);
    const turn = turns
      ? turns.take(line)
      : { text: line.replace(new RegExp(`^${RegExp.escape?.(name) ?? name}:(?:\\s+|$)`), "") };
    if (!turn) return;
    if (takeVoice(turn.text) === null) {
      turn.text = thoughts.push(turn.text);
      if (isNote(turn.text, said)) {
        marks.found.push({ kind: "remember", body: turn.text, before: "" });
        turn.text = "";
        thoughts.dropped = true;
      }
      if (!turn.text) return;
    }
    for (const text of splitShared(turn.text)) await say({ ...turn, text });
  }
  async function say(turn) {
    let { by, to, text } = turn;
    const answered = chat.log.findLast((m) => !m.deleted && (to && to !== "you" ? m.by === to : m.role === "user"));
    const reaction = text.match(REACT);
    if (reaction) {
      if (answered) reactAs(answered, by ?? id, reaction[1]);
      text = text.slice(reaction[0].length);
    }
    let shared = takeShared(text);
    if (shared && ++files > MOST_FILES) return;
    if (shared?.kind === "picture" && !shared.about) {
      pictureNext = turn;
      return;
    }
    if (text && pictureNext && pictureNext.by === by) shared ??= { ...takeShared("[picture]"), about: text };
    pictureNext = null;
    if (shared) text = "";
    let marked = takeVoice(text);
    if (sent >= limit) return;
    if (marked) marked = tidy(marked, { voice: true });
    else if (marked === null) text = tidy(text, { voice: Boolean(voiceNext) && voiceNext.by === by });
    if (members && text && marked === null) {
      text = freshStart(text, chat.log.filter((m) => m.by === by && m.text).slice(-3).map((m) => m.text));
    }
    if (text && marked === null && !shared && saidBefore(text, by, chat.log)) return;
    if (marked === "") {
      voiceNext = turn;
      return;
    }
    let voice;
    if (marked || (text && voiceNext && voiceNext.by === by)) {
      text = marked || text;
      if (!staysLocal()) {
        run.recording = true;
        if (by) run.typing = by;
        changed(id);
        voice = await makeVoice(text, by ?? id, controller.signal);
        run.recording = false;
      }
    }
    voiceNext = null;
    if (text || shared) {
      // With one person the first message lands at once, and later ones take roughly as long as
      // typing them quickly. In a group there is also time to read the message before.
      const words = text || shared.about;
      const past = Date.now() - (shownAt || startedAt);
      let pause = shownAt && !voice ? Math.min(2200, 350 + 28 * text.length) - past : 0;
      if (members) {
        const last = shownAt ? chat.log.at(-1) : null;
        pause = gap(last && (last.text || "a picture to look at"), words, calm) - past;
        const quiet = pause - typingFor(words);
        if (quiet > 0) {
          await sleep(quiet);
          if (controller.signal.aborted) return;
          pause -= quiet;
        }
      }
      if (pause > 0) {
        showWho(by);
        await sleep(pause);
      }
      if (controller.signal.aborted) return;
      shownAt = Date.now();
      sent += 1;
      // An answer to the message right above needs no quote.
      const quote = to && answered && answered !== chat.log.at(-1) && {
        by: answered.by,
        text: preview(answered).slice(0, 140),
        at: answered.at,
      };
      chat.log.push({
        role: "assistant", text, at: shownAt, by, to, ...(voice && { voice }), ...(shared && { file: shared }), ...(quote && { quote }),
      });
      if (shared) make(id, chat.log.at(-1), Boolean(nudge));
      spoke.add(by ?? id);
      run.typing = true;
      if (id !== current || document.hidden || inSettings()) chat.unread += 1;
      const { name: from, picture } = contactOf(id);
      notify(from, (by ? `${nameOf(by)}: ` : "") + preview(chat.log.at(-1)), picture, () => openChat(id));
    }
    save();
    changed(id, { arrived: Boolean(text || shared) });
  }

  const lines = new Lines();
  // In a group all lines up to the next name are one message.
  const lists = new Lists(turns ? (line) => !turns.starts(line) : undefined);
  const marks = new Marks();
  const thoughts = new Thoughts();
  let said = "";
  let problem = "";
  let photo = false;
  try {
    await hear(id, controller.signal);
    said = newWords(id);
    const before = historyOf(id);
    if (!nudge) {
      const asked = waiting(id).filter((m) => !m.deleted);
      const unseen = asked.filter((m) => m.file?.kind === "picture" && !m.file.seen);
      if (unseen.length) {
        const to = membersOf(id).find((p) => p.id === unseen.at(-1).quote?.by);
        const by = members && (to ?? membersOf(id)[Math.floor(Math.random() * membersOf(id).length)]).id;
        await say({ by: by || undefined, to: members ? "you" : undefined, text: cannotSee() });
        if (controller.signal.aborted) return;
        // Whatever else was written still gets an answer.
        if (unseen.length === asked.length) {
          run.controller = null;
          run.typing = false;
          return changed(id);
        }
        said = asked.filter((m) => m.text && !m.forwarded && !unseen.includes(m)).map((m) => m.text).join("\n");
      }
    }
    if (!nudge) {
      if (asksForHelp(said)) chat.helping = Date.now();
      help = Date.now() - (chat.helping ?? 0) < HELPS_FOR;
    }
    if (members) {
      const asked = waiting(id).filter((m) => !m.deleted);
      const last = asked.at(-1);
      if (!nudge && last && !last.file && !last.forwarded && asksToStop(last.text, membersOf(id).map((p) => p.name))) return calmDown(id);
      if (asksToGoOn(last?.text)) delete chat.calm;
      calm = chat.calm > Date.now();
      photo = asked.some((m) => m.file);
      limit = most({ calm, nudge, photo, help, said });
    }
    const files = await documentsIn(chat.log, said);
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: before,
        route: chosenRoute(),
        ...answering(id),
        nudge,
        calm,
        help,
        voice: !staysLocal(),
        share: true,
        files,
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
        for (const line of lines.push(marks.push(event.text))) for (const whole of help ? lists.push(line) : [line]) await deliver(whole);
      }
      if (controller.signal.aborted) return;
    }
    if (!problem) {
      const left = [...lines.push(marks.rest()), ...lines.rest()];
      for (const line of help ? [...left.flatMap((one) => lists.push(one)), ...lists.rest()] : left) await deliver(line);
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    problem =
      error instanceof TypeError
        ? ONLINE ? "No connection. Try again when you have signal." : "The companion is not running. Start it again."
        : error.message;
  }
  if (controller.signal.aborted) return;
  run.controller = null;
  run.typing = false;
  run.recording = run.opening = false;
  // It only thought aloud, so it gets one more chance to answer.
  if (!nudge && !problem && !sent && thoughts.dropped && !run.again) {
    run.again = true;
    return reply(id);
  }
  run.again = false;
  // Nobody asked for a message that was going to come unprompted, so its failure stays quiet.
  if (!problem && !sent && thoughts.dropped) problem = "No answer came. Send your message again.";
  run.problem = nudge ? "" : problem;
  if (!nudge && !problem) settle(id, marks.found, spoke, said);
  changed(id);
  if (!nudge && !problem) {
    // Now and then they carry on without you, but not when you want it calm or just showed something.
    if (!calm && !photo) textFirst(id, "quiet", 100_000 + Math.random() * 120_000);
  }
}

// ---- Texting first ----

// Sends at most one unprompted message, and none if the person left, is typing or turned it off.
function textFirst(id, kind, delay) {
  const run = runOf(id);
  clearTimeout(run.idle);
  run.idle = setTimeout(() => {
    const busy = run.typing || inMeeting(id) || input.value.trim() || document.hidden || id !== current;
    if (!busy && on("texts-first")) reply(id, kind);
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
  const sends = on("enter-sends") ? !event.shiftKey : event.ctrlKey;
  if (event.key === "Enter" && sends && !event.isComposing) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!current) return;
  if (editing) return saveEdit(text);
  const { staged = [] } = runOf(current);
  if (!text && !staged.length) return;
  input.value = "";
  resize();
  showEmoji(false);
  if (staged.length) sendFiles(current, staged, text);
  else send(text, { quote: takeQuote(current) });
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

// ---- Files to send ----

const MOST_STAGED = 10;

// The files picked for the open chat, above the box. What you write goes with the first one.
function drawStaged() {
  const { staged = [] } = runOf(current);
  $("staged").hidden = !staged.length;
  input.placeholder = staged.length ? "Add a caption" : "Type a message";
  $("staged").replaceChildren(
    ...staged.map((one) => {
      const node = el("div", one.file.kind);
      if (one.file.kind === "picture") {
        const picture = el("img");
        picture.alt = one.file.name;
        picture.src = one.address ??= URL.createObjectURL(one.blob);
        picture.addEventListener("load", () => (one.sides = [picture.naturalWidth, picture.naturalHeight]));
        node.append(picture);
      } else {
        node.append(el("span", "", `${one.file.name}, ${sizeOf(one.file.size)}`));
      }
      node.append(iconButton("close", `Remove ${one.file.name}`, () => {
        staged.splice(staged.indexOf(one), 1);
        URL.revokeObjectURL(one.address);
        drawStaged();
      }));
      return node;
    }),
  );
}

let preparing = Promise.resolve();

async function stage(chosen) {
  const id = current;
  if (!id || !chosen.length) return;
  stopEditing();
  for (const one of chosen) {
    if (runOf(id).staged?.length >= MOST_STAGED) {
      toast(`You can send up to ${MOST_STAGED} files at once`);
      break;
    }
    const next = { file: { name: one.name || "file", size: one.size, kind: "document" } };
    if (isPicture(one)) {
      // It shows at once, and is made smaller while you look at it or write something with it.
      Object.assign(next, { address: URL.createObjectURL(one) });
      next.file.kind = "picture";
    }
    // One after another, because a phone has no room for many large pictures at the same time.
    next.ready = preparing = preparing.catch(() => {}).then(() => prepare(one)).then((ready) => Object.assign(next, ready));
    next.ready.then(
      () => next.file.kind !== "picture" && id === current && drawStaged(),
      (error) => {
        toast(error.message);
        runOf(id).staged = runOf(id).staged.filter((other) => other !== next);
        if (id === current) drawStaged();
      },
    );
    (runOf(id).staged ??= []).push(next); // sending in the meantime starts a new list
    if (id === current) drawStaged();
  }
  if (id === current && !TOUCH.matches) input.focus();
}

async function sendFiles(id, staged, text) {
  runOf(id).staged = [];
  drawStaged();
  let quote = takeQuote(id);
  while (staged.length) {
    const one = staged.shift();
    if (!one.blob && !one.sides) {
      try {
        await one.ready;
      } catch {
        continue; // The reason was shown already.
      }
    }
    // The message is there at once. Making the picture smaller and keeping it go on behind it.
    const file = one.blob ? one.file : pictureFile(one.file.name, ...one.sides);
    const { id: fileId, kept } = keepSoon(one.ready, file.kind === "picture" && one.address);
    file.id = fileId;
    send(text, { id, file, quote });
    kept.then(
      () => {
        // News from another device may have put another copy of the message there.
        const there = chatOf(id).log.find((m) => m.file?.id === fileId)?.file;
        if (there) Object.assign(there, one.file, { id: fileId });
        save();
      },
      () => {
        chatOf(id).log = chatOf(id).log.filter((m) => m.file?.id !== fileId);
        save();
        changed(id);
        toast("There is no room left on this device for that file");
      },
    );
    text = "";
    quote = undefined;
  }
}

$("attach").addEventListener("click", (event) =>
  openMenu(event.currentTarget, [
    ["Document", () => chooseFiles().then(stage)],
    ["Photos and videos", () => chooseFiles({ accept: "image/*,video/*" }).then(stage)],
    TOUCH.matches && ["Camera", () => chooseFiles({ accept: "image/*", camera: true }).then(stage)],
  ]),
);
input.addEventListener("paste", (event) => {
  const { files, types } = event.clipboardData;
  // Words copied from Word also come with a picture of them.
  if (!files.length || types.includes("text/plain")) return;
  event.preventDefault();
  stage([...files]);
});
const pane = $("chat-pane");
const carries = (event) => current && event.dataTransfer?.types.includes("Files");
pane.addEventListener("dragover", (event) => {
  if (!carries(event)) return;
  event.preventDefault();
  pane.classList.add("over");
});
pane.addEventListener("dragleave", (event) => {
  if (!pane.contains(event.relatedTarget)) pane.classList.remove("over");
});
pane.addEventListener("drop", (event) => {
  pane.classList.remove("over");
  if (!carries(event)) return;
  event.preventDefault();
  stage([...event.dataTransfer.files]);
});
setUpFiles();

// ---- Voice messages ----

let recording = null; // { id, recorder }

function closeRecording() {
  recording = null;
  $("recording").hidden = true;
  $("meter").replaceChildren();
}

async function sendRecording() {
  const done = recording;
  if (!done) return;
  closeRecording();
  try {
    const voice = await done.recorder.finish();
    if (voice) send("", { id: done.id, voice, quote: takeQuote(done.id) });
    else toast("That was too short to send");
  } catch {
    toast("The recording could not be saved");
  }
}

$("record").addEventListener("click", async () => {
  // Choosing this computer promises that nothing is sent out, and hearing you needs Groq.
  if (staysLocal()) return toast("Voice messages are written down by Groq online. Pick another option in Settings, under Replies.");
  const id = current;
  try {
    const recorder = await Recording.start((seconds, level) => {
      $("recorded").textContent = length(Math.floor(seconds));
      const bar = el("i");
      bar.style.height = `${level * 100}%`;
      $("meter").append(bar);
      if ($("meter").children.length > 200) $("meter").firstChild.remove();
    }, sendRecording);
    if (recording) return recorder.cancel();
    recording = { id, recorder };
  } catch (error) {
    return toast(
      { NotAllowedError: "Allow the microphone for this page, then try again", NotFoundError: "No microphone was found" }[
        error.name
      ] ?? "The microphone could not be used",
    );
  }
  clearTimeout(runOf(id).idle);
  $("recorded").textContent = "0:00";
  $("recording").hidden = false;
  $("send-recording").focus();
});
$("send-recording").addEventListener("click", sendRecording);
$("cancel-recording").addEventListener("click", () => {
  recording?.recorder.cancel();
  closeRecording();
  input.focus();
});

const tidySounds = () => {
  const all = Object.values(chats).flatMap((chat) => chat.log);
  forget(all).catch(() => {});
  forgetFiles([...all, ...statusFiles()]).catch(() => {});
};

// ---- What you can do with a chat ----

function empty(id, { kept }) {
  stop(id);
  replyTo(null, id);
  if (id === current) silence();
  if (kept) Object.assign(chatOf(id), { log: [], unread: 0, kept });
  else delete chats[id];
  save();
  tidySounds();
}

async function clearChat(p) {
  if (!(await sure("Clear this chat?", `All messages with ${p.name} are deleted. This cannot be undone.${p.members ? "" : " Your relationship and what they remember stay."}`, "Clear chat"))) return;
  empty(p.id, { kept: true });
  changed(p.id);
}

async function deleteChat(p) {
  const text = `The chat with ${p.name} is deleted. They stay in your contacts, with your relationship and what they remember.`;
  if (!(await sure("Delete this chat?", text, "Delete chat"))) return;
  if (p.id === current) {
    input.value = "";
    closeChat();
  }
  empty(p.id, { kept: false });
  drawContacts();
}

async function resetRelationship(p) {
  const text = `You and ${p.name} start again at level 0, and they forget what they remember about you. Rewards you already have stay yours. The chat itself stays, so clear that too if they should not read it again.`;
  if (!(await sure("Reset this relationship?", text, "Reset"))) return;
  resetBond(p.id);
  portrait($("avatar"), p);
  drawStatus();
  drawContacts();
}

function set(id, name, value) {
  if (value) chatOf(id)[name] = true;
  else delete chatOf(id)[name];
  save();
  drawContacts();
}

const removeContact = (p) => (p.members ? deleteGroup(p, groupEvents.removed) : deletePerson(p, personEvents.removed));

function chatMenu(p) {
  const saved = chats[p.id] ?? {};
  const unread = unreadOf(p.id) > 0;
  return [
    [saved.pinned ? "Unpin chat" : "Pin chat", () => set(p.id, "pinned", !saved.pinned)],
    [saved.favourite ? "Remove from favourites" : "Add to favourites", () => set(p.id, "favourite", !saved.favourite)],
    [
      unread ? "Mark as read" : "Mark as unread",
      () => {
        if (p.id === current) closeChat();
        chatOf(p.id).unread = 0;
        set(p.id, "marked", !unread);
      },
    ],
    saved.log?.length && ["Clear chat", () => clearChat(p), true],
    p.members ? ["Delete group", () => removeContact(p), true] : ["Delete chat", () => deleteChat(p), true],
  ];
}

// ---- The drawer on the right ----

let moveBond = null; // redraws the relationship on the open contact page
let drawer = ""; // "info", "find", "starred" or "" when it is closed

function closeDrawer() {
  drawer = "";
  $("drawer").hidden = true;
  document.body.classList.remove("in-drawer");
}

function openDrawer(what) {
  drawer = what;
  $("drawer").hidden = false;
  $("info").hidden = what !== "info";
  $("finder").hidden = what === "info";
  $("finding").hidden = what !== "find";
  document.body.classList.add("in-drawer");
  if (what === "info") {
    drawInfo();
    $("close-drawer").focus();
  } else if (what === "starred") {
    $("drawer-title").textContent = "Starred messages";
    $("edit-contact").hidden = true;
    drawFound();
    $("close-drawer").focus();
  } else {
    $("drawer-title").textContent = "Search messages";
    $("edit-contact").hidden = true;
    $("find").value = "";
    drawFound();
    $("find").focus();
  }
}

// Loads everyone again after a picture changed, and draws what shows them.
async function redrawPictures({ load = true } = {}) {
  if (load) await loadPeople();
  else withWaiting(people);
  if (current) {
    portrait($("avatar"), contactOf(current));
    drawChat();
  }
  drawContacts();
  drawUpdates();
  if (drawer !== "info") return;
  const { scrollTop } = $("info");
  drawInfo();
  $("info").scrollTop = scrollTop;
}

async function choosePicture(p, files = []) {
  // A picture chosen here shows at once. More than one goes into their pictures.
  const show = files.length < 2;
  await addPictures(p, { files, several: !show, show });
}

async function firstPicture(p) {
  try {
    await originalPicture(p);
    await redrawPictures();
  } catch (error) {
    toast(error.message);
  }
}

function pictureButtons(p) {
  const row = el("div", "picture-buttons");
  const add = (label, act, ...image) => {
    const button = el("button", "plain");
    button.type = "button";
    button.append(...image, label);
    button.addEventListener("click", act);
    row.append(button);
  };
  add("Change picture", () => choosePicture(p), icon("camera"));
  if (p.own_picture) add("Use the original", () => firstPicture(p));
  return row;
}

// The latest pictures and documents of a chat, on its contact page.
function sharedCard(p) {
  const all = (chats[p.id]?.log ?? []).filter((m) => m.file?.id).reverse();
  if (!all.length) return [];
  const card = el("div", "card shared-files");
  card.append(el("h3", "", "Photos and documents"));
  const goTo = (node, message) => {
    node.type = "button";
    node.addEventListener("click", () => {
      if (matchMedia(NARROW).matches) closeDrawer();
      jumpTo(chatOf(p.id).log.indexOf(message));
    });
    return node;
  };
  const shelf = el("div", "strip");
  const photos = all.filter(isPhoto);
  const show = (some) =>
    shelf.append(...some.map((message) => {
      const button = el("button", "snap");
      button.type = "button";
      button.ariaLabel = `Photo from ${when(message.at)}`;
      if (message.file.tiny?.startsWith("data:image/")) button.style.background = `url("${message.file.tiny}") center / cover`;
      button.append(thumbnail(message.file));
      button.addEventListener("click", () => openPictures(message));
      return button;
    }));
  show(photos.slice(0, 9));
  if (photos.length) card.append(shelf);
  if (photos.length > 9) {
    const rest = el("button", "plain", `See all ${photos.length}`);
    rest.type = "button";
    rest.addEventListener("click", () => {
      show(photos.slice(9));
      rest.remove();
    });
    card.append(rest);
  }
  for (const message of all.filter((m) => m.file.kind !== "picture").slice(0, 5)) {
    const row = el("button", "result");
    row.append(el("strong", "", message.file.name), timeTag(message.at, when(message.at)), el("span", "last", sizeOf(message.file.size)));
    card.append(goTo(row, message));
  }
  return [card];
}

function drawInfo() {
  const p = contactOf(current);
  moveBond = null;
  $("drawer-title").textContent = p.members ? "Group info" : "Contact info";
  // People who came with the app cannot be changed, only deleted.
  $("edit-contact").hidden = !p.members && !p.own;
  const top = el("div", "card");
  const picture = el("span", "avatar");
  portrait(picture, p);
  if (p.picture) {
    picture.classList.add("opens");
    Object.assign(picture, { role: "button", tabIndex: 0, ariaLabel: `Open the picture of ${p.name}` });
    picture.addEventListener("click", () => openProfile(p));
    picture.addEventListener("keydown", (event) => event.key === "Enter" && openProfile(p));
  }
  top.append(picture, el("h2", "", p.name), el("p", "", p.members ? `Group, ${membersOf(p.id).length} people and you` : describe(p)));
  if (!p.members) {
    top.append(pictureButtons(p));
    dropOn(top, (files) => (files.length ? choosePicture(p, files) : toast("Copy the picture instead, then choose Change picture and press Ctrl+V.")));
  }
  const quick = el("div", "quick");
  const add = (name, label, act) => {
    const button = el("button");
    button.type = "button";
    button.append(icon(name), label);
    button.addEventListener("click", act);
    quick.append(button);
  };
  add("phone", "Call", () => $("call").click());
  if (p.members) add("podium", "Meeting", () => planMeeting(p));
  add("search", "Search", () => openDrawer("find"));
  top.append(quick);
  const nodes = [top];
  if (p.members) {
    const list = el("div", "card list");
    list.append(el("h3", "", "Members"), ...membersOf(p.id).map((m) => contactRow(m, openChat)));
    nodes.push(list, ...sharedCard(p));
  } else {
    const about = el("div", "card about-them");
    about.append(el("h3", "", "About"), el("p", "", p.summary));
    const [cards, move] = bondCards(p, { times: () => timesOf(p.id),
      when,
      colour: () => chats[p.id]?.colour ?? "",
      paint(colour) {
        if (colour) chatOf(p.id).colour = colour;
        else delete chatOf(p.id).colour;
        save();
        drawStatus();
      },
      rewards: () => rewardCount(p.id),
      holders: () => holders(p),
      async giveUp() {
        const text = `You and ${p.name} go back to level 9, and someone else can have the place.`;
        if (!(await sure(`Give up your ${p.top_level} place?`, text, "Give it up"))) return;
        giveUpPlace(p.id);
        portrait($("avatar"), p);
        drawStatus();
        drawContacts();
        drawInfo();
      },
    });
    moveBond = move;
    ahead(p.library.pictures.map((one) => one.face).concat(p.library.pictures.map((one) => one.whole)));
    nodes.push(about, ...sharedCard(p), pictureCard(p, redrawPictures, { status: postPicture, postSaved, route: chosenRoute, forward: forwardPicture }), voiceCard(p, staysLocal), mindCard(p, minds), ...cards);
    const shared = groups.filter((g) => g.members.includes(p.id));
    if (shared.length) {
      const list = el("div", "card list");
      list.append(
        el("h3", "", shared.length === 1 ? "1 group in common" : `${shared.length} groups in common`),
        ...shared.map((g) => {
          const row = personRow(portrait, g, membersOf(g.id).map((m) => m.name).join(", "));
          row.addEventListener("click", () => openChat(g.id));
          return row;
        }),
      );
      nodes.push(list);
    }
  }
  const acts = el("div", "card list");
  const act = (name, label, run, danger) => {
    const button = el("button", danger ? "item danger" : "item");
    button.type = "button";
    button.append(icon(name), el("strong", "", label));
    button.addEventListener("click", async () => {
      await run();
      if (drawer === "info") drawInfo();
    });
    acts.append(button);
  };
  const favourite = chats[p.id]?.favourite;
  act("star", "Starred messages", () => openDrawer("starred"));
  act("heart", favourite ? "Remove from favourites" : "Add to favourites", () => set(p.id, "favourite", !favourite));
  if (!p.members) act("undo", "Reset relationship", () => resetRelationship(p), true);
  act("close", "Clear chat", () => clearChat(p), true);
  act("bin", p.members ? "Delete group" : `Delete ${p.name}`, () => removeContact(p), true);
  nodes.push(acts);
  $("info").replaceChildren(...nodes);
  fillRewards($("info").querySelector(".rewards"));
}

function drawFound() {
  if (drawer === "starred") {
    const starred = starredIn([contactOf(current)]);
    $("found").replaceChildren(...(starred.length ? starred.map((one) => starredRow(one, false)) : [noStars()]));
    return;
  }
  const wanted = $("find").value.trim().toLowerCase();
  const found = wanted ? findMessages(wanted, [contactOf(current)], 100) : [];
  $("found").replaceChildren(
    ...found.map(([, message, i]) => {
      const row = el("button", "result");
      row.type = "button";
      row.append(timeTag(message.at, `${day(message.at)}, ${clock(message.at)}`), around(findable(message), wanted));
      row.addEventListener("click", () => {
        if (matchMedia(NARROW).matches) closeDrawer();
        jumpTo(i);
      });
      return row;
    }),
  );
  if (!found.length) {
    $("found").append(el("p", "empty", wanted ? "No messages found" : `Search for messages with ${contactOf(current).name}`));
  }
}

function openVoice() {
  openDrawer("info");
  const card = $("info").querySelector(".voice-card");
  card.scrollIntoView({ block: "start" });
  card.querySelector("input").focus({ preventScroll: true });
}

$("open-info").addEventListener("click", () => (drawer === "info" ? closeDrawer() : openDrawer("info")));
$("open-find").addEventListener("click", () => openDrawer("find"));
$("find").addEventListener("input", drawFound);
$("close-drawer").addEventListener("click", closeDrawer);
$("edit-contact").addEventListener("click", editCurrent);
$("chat-menu").addEventListener("click", (event) => {
  const p = contactOf(current);
  openMenu(event.currentTarget, [
    [p.members ? "Group info" : "Contact info", () => openDrawer("info")],
    !p.members && ["Change voice", openVoice],
    p.members && ["Start a discussion or meeting", () => planMeeting(p)],
    ["Close chat", closeChat],
    ...chatMenu(p),
  ]);
});

// ---- Everything else ----

const NARROW = "(max-width: 44rem)";

for (const button of $("filters").children) {
  button.addEventListener("click", () => {
    for (const other of $("filters").children) other.setAttribute("aria-pressed", String(other === button));
    drawContacts();
  });
}
$("search").addEventListener("input", drawContacts);
$("people-search").addEventListener("input", drawPeople);
$("back").addEventListener("click", closeChat);
$("new-chat-open").addEventListener("click", () => newChat());
$("intro-new").addEventListener("click", () => newChat());
$("new-call").addEventListener("click", () => newChat(true));
$("calls").addEventListener("shown", drawCalls);
$("chats-menu").addEventListener("click", (event) =>
  openMenu(event.currentTarget, [
    ["New group", newGroup],
    ["New discussion or meeting", () => planMeeting()],
    ["New contact", newPerson],
    ["Starred messages", () => go("starred")],
    ["Settings", () => go("settings")],
  ]),
);

const groupEvents = {
  draw: face,
  saved(group) {
    stop(group.id);
    closeDrawer();
    openChat(group.id);
  },
  removed(group) {
    if (group.id === current) closeChat();
    empty(group.id, { kept: false });
    drawContacts();
  },
};
$("new-group").addEventListener("click", newGroup);
$("new-meeting").addEventListener("click", () => planMeeting());

async function loadPeople() {
  const cast = await (await fetch("/api/personalities")).json();
  people = withWaiting(cast.personalities);
  fetchAhead();
  gone = cast.deleted;
  setPlaces(cast.places);
  drawCredits();
  drawDeleted(gone, personEvents);
  loadRewards();
  return cast;
}

// Has the pictures you are likely to open next on this device already.
function fetchAhead() {
  const recent = Object.values(chats).sort((a, b) => (b.log.at(-1)?.at ?? 0) - (a.log.at(-1)?.at ?? 0)).slice(0, 10);
  const files = recent.flatMap(({ log }) => log.filter((m) => m.file?.id && m.file.kind === "picture").slice(-6).map((m) => m.file));
  const now = statusPictures();
  ahead(
    [...people.map((p) => p.picture), ...now.addresses, ...people.flatMap((p) => p.library.pictures.map((one) => one.face))],
    [...now.files, ...files],
  );
}

// What agent.js needs to work out how someone thinks.
const minds = {
  route: chosenRoute,
  async changed(id) {
    await loadPeople();
    if (drawer === "info" && current === id) drawInfo();
  },
};

const personEvents = {
  draw: face,
  route: chosenRoute,
  async saved(id) {
    await loadPeople();
    closeDrawer();
    openChat(id);
    workOut(personOf(id), minds);
  },
  async removed(person) {
    // Their chat is kept, so that bringing them back brings it back too.
    for (const id of [person.id, ...groups.filter((g) => g.members.includes(person.id)).map((g) => g.id)]) stop(id);
    if (person.id === current) closeChat();
    if (chats[person.id]) chats[person.id].unread = 0;
    save();
    await loadPeople();
    if (current) drawChat();
    drawContacts();
    toast(`${person.name} was deleted`);
  },
  async back(person) {
    await loadPeople();
    // Someone else may have taken their place at the last level.
    if (levelWith(person.id) === 10 && isFull(personOf(person.id))) giveUpPlace(person.id);
    openChat(person.id);
  },
  async erased(person) {
    delete chats[person.id];
    // Remove every local reference, not just the contact card.
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i];
      group.members = group.members.filter((id) => id !== person.id);
      if (group.members.length < 2) {
        delete chats[group.id];
        groups.splice(i, 1);
      }
    }
    for (let i = calls.length - 1; i >= 0; i--) {
      if (calls[i].id === person.id) calls.splice(i, 1);
    }
    localStorage.setItem("calls", JSON.stringify(calls));
    eraseBond(person.id);
    eraseRewards(person.id);
    save();
    tidySounds();
    await loadPeople();
    if (current) changed(current);
    drawContacts();
    drawCalls();
  },
};

function newPerson() {
  editPerson(null, personEvents);
}
$("new-person").addEventListener("click", newPerson);

function editCurrent() {
  const p = contactOf(current);
  if (p.members) editGroup(p, [...people].sort(byName), groupEvents);
  else editPerson(p, personEvents);
}

// What arrived in the open chat counts as read once you can see it again.
function seen() {
  if (document.hidden || inSettings() || !current) return;
  chatOf(current).unread = 0;
  save();
  drawContacts();
}
document.addEventListener("visibilitychange", seen);
// Voices that could not be made when the message came, for example because the phone went to sleep.
async function completeVoice(id, message) {
  const worked = await complete(message, message.by ?? id);
  save();
  if (id === current) changed(id);
  return worked;
}

const RECENT = 3 * 24 * 60 * 60_000; // older ones are made when you play them
const PAUSE = 2 * 60_000;
let completing = false;
let first = true; // since the app opened, when a missing key may have been added
let nextAt = 0; // a service that is busy is asked less and less often
let pauseNow = PAUSE;
async function completeVoices() {
  if (completing || Date.now() < nextAt || document.hidden || !navigator.onLine || staysLocal()) return;
  completing = true;
  const missing = Object.entries(chats)
    .flatMap(([id, chat]) => chat.log.map((message) => ({ id, message })))
    .filter(({ id, message }) => isMissing(message) && (first || !message.voice.lasting) && personOf(message.by ?? id) && Date.now() - message.at < RECENT)
    .sort((a, b) => b.message.at - a.message.at);
  first = false;
  for (const { id, message } of missing) {
    if (document.hidden) break;
    if (!(await completeVoice(id, message)) && isMissing(message)) {
      nextAt = Date.now() + pauseNow;
      pauseNow = Math.min(pauseNow * 2, 30 * 60_000);
      break;
    }
    pauseNow = PAUSE;
  }
  completing = false;
}
document.addEventListener("visibilitychange", completeVoices);
addEventListener("online", completeVoices);
setInterval(completeVoices, PAUSE);

// A phone may stop the app without a word once you leave it.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  if (!editing) keepDraft();
  save();
});
const isBusy = () =>
  Object.values(live).some((run) => run.typing || run.controller || run.staged?.length) || isRunning() || recording || editing ||
  covered() || making.size || ["person", "group", "profile"].includes(place());

// Whether opening the page again would cut nothing off.
export const idle = () =>
  !isBusy() && !completing && !isPlaying() && !inSettings() && !input.value &&
  !Object.values(chats).some(({ log }) => log?.at(-1)?.role === "user" && Date.now() - log.at(-1).at < 60_000); // about to be answered

// Your other device changed something, and it is about to be put in place. Not in the middle of anything.
document.addEventListener("before-news", (event) => {
  if (isBusy()) return event.preventDefault();
  keepDraft();
  save();
});
document.addEventListener("news-taken", ({ detail }) => {
  const { scrollTop } = log;
  if (current && !contactOf(current)) closeChat();
  if (current && detail.has(`chats/${current}`)) {
    const follow = nearBottom();
    const draft = chatOf(current).draft ?? "";
    // What you are writing right now stays.
    if (document.activeElement !== input || !input.value.trim()) input.value = draft;
    resize();
    drawChat();
    if (follow) toBottom();
    else log.scrollTop = scrollTop;
    seen();
  }
  if (drawer === "info" && current) drawInfo();
  if (detail.has("route")) markRoute();
  drawContacts();
  drawCalls();
  redrawReactors();
  // Someone who was added on the other device.
  if (Object.keys(chats).some((id) => !contactOf(id))) loadPeople().then(drawContacts, () => {});
});

// A phone can stop the page at any time, so it notes which chat is open. It does so after a moment, so
// that a chat that cannot be opened is not opened again and again.
const OPEN_AGAIN = 30 * 60_000;
let noting = null;
function noteOpen() {
  clearTimeout(noting);
  if (!TOUCH.matches) return;
  if (!current) return localStorage.removeItem("open-chat");
  noting = setTimeout(keepOpen, 3000);
}
// Also before the page moves to a newer version, so that you are back where you were.
export function keepOpen() {
  if (current) localStorage.setItem("open-chat", JSON.stringify([current, document.body.classList.contains("in-chat"), Date.now()]));
}
function wasOpen() {
  try {
    const [id, inChat, at] = JSON.parse(localStorage.getItem("open-chat")) ?? [];
    localStorage.removeItem("open-chat");
    return Date.now() - at < OPEN_AGAIN && contactOf(id) ? { id, inChat } : null;
  } catch {
    return null;
  }
}
document.addEventListener("left-settings", seen);
window.addEventListener("pagehide", () => {
  keepDraft();
  save();
});

const PRESSED = {
  N: () => newChat(),
  G: newGroup,
  K: () => {
    go("chats", { focus: false });
    $("search").focus();
  },
  F: () => {
    if (!current) return;
    if (inSettings()) go("chats", { focus: false });
    openDrawer("find");
  },
  S: () => go("settings"),
};

document.addEventListener("keydown", (event) => {
  if (covered()) return;
  const key = event.code.replace("Key", "");
  if (event.ctrlKey && event.altKey && SHORTCUTS.some(([k]) => k === key)) {
    event.preventDefault();
    PRESSED[key]();
    return;
  }
  // A search box with text in it is emptied by the browser first.
  if (event.key !== "Escape" || event.isComposing) return;
  if (event.target.type === "search" && event.target.value) return;
  escape();
});

// Closes the nearest thing, for Esc and for the back button of a phone. False when nothing was open.
export function escape() {
  if (recording) return true;
  if (inSettings()) back();
  else if (!$("emoji").hidden) showEmoji(false);
  else if (editing) stopEditing();
  else if (current && runOf(current).quote) replyTo(null);
  else if (drawer) closeDrawer();
  else if (!back()) {
    if (!current) return false;
    closeChat();
  }
  return true;
}

function markRoute() {
  const all = [...document.querySelectorAll("#routes input")];
  const saved = localStorage.getItem("route") ?? "";
  const chosen = all.find((radio) => !radio.disabled && radio.value === saved) ?? all[0];
  if (chosen) chosen.checked = true;
}

function drawRoutes() {
  const choices = [{ id: "", label: "Automatic", model: "the first one that can answer", configured: true }, ...routes];
  for (const r of choices) {
    const label = el("label");
    const radio = el("input");
    Object.assign(radio, { type: "radio", name: "route", value: r.id, disabled: !r.configured });
    label.append(radio, `${r.label} `, el("small", "", r.configured ? r.model : `needs ${r.key_env}`));
    $("routes").append(label);
  }
  markRoute();
  $("routes").addEventListener("change", () => localStorage.setItem("route", chosenRoute() ?? ""));
}

// Notes about the app as a whole go above the chats.
function notice(text) {
  $("notices").append(el("p", "", text));
}

async function start() {
  await startWaiting(redrawPictures);
  const [cast, status] = await Promise.all([loadPeople(), fetch("/api/routes").then((r) => r.json())]);
  routes = status;
  const open = wasOpen(); // on a computer only after a move to a newer version; before anything is drawn, which notes what is open now
  drawRoutes();
  tidySounds();
  go("chats", { focus: false });
  drawContacts();
  startStatus({
    people: () => people,
    draw: face,
    describe,
    route: chosenRoute,
    when: (at) => `${day(at)}, ${clock(at)}`,
    reply(post, text) {
      openChat(post.by);
      send(text, { status: saidIn(post) });
    },
  });
  sendWaiting();
  const turn = async () => (await turnPictures()) && !covered() && redrawPictures();
  turn();
  setInterval(turn, 30 * 60_000);
  startRewards({
    people: () => people,
    draw: face,
    hue: hueOf,
    describe,
    route: chosenRoute,
    when: (at) => `${day(at)}, ${clock(at)}`,
    best: (id) => bestOf(id, timesOf(id)),
    lines: wordsWith,
    changed(id) {
      if (current) changed(current);
      if (drawer === "info" && current === id) drawInfo();
    },
  });
  if (!people.length) throw new Error("There are no personalities to talk to. Add one under New chat.");
  if (open) {
    openChat(open.id);
    document.body.classList.toggle("in-chat", open.inChat);
  }
  setTimeout(() => workOutAll(people, minds), 6000);
  setTimeout(completeVoices, 3000);
  for (const problem of cast.problems) notice(`Skipped a personality. ${problem}`);
  if (!routes.some((r) => r.configured && !r.local)) {
    notice(
      ONLINE
        ? "No API keys here yet. On your computer, type talk --here, then open Settings, Use on your phone, and press Send."
        : document.documentElement.dataset.phone
          ? "To get replies, put in a free API key under Settings, Replies."
          : "No API keys found, so only the model on this computer can answer. Put a key in under Settings, Replies.",
    );
  }
}

start()
  .catch((error) => {
    go("chats", { focus: false });
    if (!(error instanceof TypeError)) return notice(error.message);
    // A TypeError is either the server not answering or something here that broke.
    console.error(error);
    notice(`${APP} could not open fully. Check that it is running, then refresh. If that does not help, reset the screen.`);
    const fix = el("button", "plain", "Fix problems");
    fix.type = "button";
    fix.dataset.go = "repair";
    $("notices").append(fix);
  })
  .finally(() => {
    $("opening").remove();
    repair.started();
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
  history: () => historyOf(current, (m) => (m.file ? forModel(m) : m.text || forModel(m))),
  // Adds one finished message to a chat, on the page and in what is saved. `by` is for groups.
  show(role, text, id = current, by = undefined) {
    clearTimeout(runOf(id).idle);
    chatOf(id).log.push({ role, text, at: Date.now(), by });
    save();
    changed(id, { arrived: true });
  },
  newWords: () => newWords(current),
  settle,
  busy: () => Boolean(live[current]?.typing),
  // Remembers a call for the Calls list. `ms` is how long it lasted, or 0 if it never connected.
  called(id, at, ms) {
    calls.unshift({ id, at, ms });
    calls.splice(50);
    localStorage.setItem("calls", JSON.stringify(calls));
    drawCalls();
  },
  isLocal: staysLocal,
  // Stops a reply being typed, and any message they were about to send first.
  hush() {
    silence();
    pause(current);
    stop(current);
    changed(current);
  },
};
