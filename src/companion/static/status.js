// The Status tab: short updates that people post, which disappear after a day.
import { addressOf, makeStatusPicture } from "./files.js";
import { el } from "./format.js";
import { takeNews } from "./news.js";
import { personRow, toast } from "./panels.js";
import { DAY, due, photosFor, pickPhoto, pictureFor } from "./schedule.js";
import { on } from "./settings.js";

const $ = (id) => document.getElementById(id);
const viewer = $("viewer");
const CHECK = 20 * 60_000; // how often to see whether someone should post
const NEW_A_DAY = 4; // new pictures by themselves, so that chats keep most of the free ones
const REMEMBERED = 7 * DAY; // older posts are kept this long so nobody repeats themselves

// { posts: [{ by, text, at, seen, photo, file }], handled: { key: time } }
// `photo` is the id of a saved picture and `file` is a new one, as in a message (see files.js).
function load() {
  try {
    return { posts: [], handled: {}, ...JSON.parse(localStorage.getItem("status")) };
  } catch {
    return { posts: [], handled: {} };
  }
}
const saved = load();
takeNews("status", saved, load);
let app = {}; // people(), draw(node, person), describe(person), route(), when(at), reply(post, text)
let writing = false;
let noNew = 0; // until when no new pictures are tried, because the last one failed

function save() {
  const now = Date.now();
  saved.posts = saved.posts.filter((post) => post.at > now - REMEMBERED);
  for (const [key, at] of Object.entries(saved.handled)) if (at < now - 2 * DAY) delete saved.handled[key];
  try {
    localStorage.setItem("status", JSON.stringify(saved));
  } catch {
    // Storage is full or blocked. The updates still show until the page closes.
  }
}

const personOf = (id) => app.people().find((p) => p.id === id);
const byTime = (a, b) => a.at - b.at;

// What someone has up now, oldest first.
export const showing = (id) =>
  saved.posts.filter((post) => post.by === id && post.at > Date.now() - DAY && (!post.photo || photoOf(post))).sort(byTime);

// A photo that was removed, or is not for Status any more, takes its update down with it.
const photoOf = (post) => photosFor(personOf(post.by)).find((p) => p.id === post.photo);

// ---- Posting ----

// When each saved picture was last posted.
const usedAt = () => new Map(saved.posts.filter((p) => p.photo).sort(byTime).map((p) => [p.photo, p.at]));
const madeToday = () => saved.posts.filter((p) => p.file && !p.asked && p.at > Date.now() - DAY).length;

// How many new pictures can still be made by themselves now.
async function newLeft() {
  if (!on("status-pictures") || Date.now() < noNew) return 0;
  const { cloudflare, nvidia } = await (await fetch("/api/sharing")).json();
  return cloudflare || nvidia ? Math.max(0, NEW_A_DAY - madeToday()) : 0;
}

async function post() {
  if (writing || document.hidden || !on("statuses")) return;
  const { write, skip } = due(app.people(), Date.now(), saved.handled);
  for (const { key, at } of skip) saved.handled[key] = at;
  if (!write.length) return save();
  writing = true;
  try {
    const lately = (id) => saved.posts.filter((p) => p.by === id).sort(byTime).map((p) => p.text).filter(Boolean).slice(-3);
    const used = usedAt();
    let left = await newLeft();
    for (const one of write) {
      Object.assign(one, pictureFor(personOf(one.by), one.key, { used, canMake: left > 0, now: Date.now() }));
      if (one.fresh) left -= 1;
    }
    const response = await fetch("/api/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posters: write.map(({ by, photo }) => ({ id: by, before: lately(by), photo })), route: app.route() }),
    });
    // Nobody asked for these, so a failure stays quiet and the next check tries again.
    if (!response.ok) return;
    const { posts } = await response.json();
    for (const { by, at, key, photo } of write) {
      saved.handled[key] = at;
      const text = posts.find((p) => p.by === by)?.text;
      // A photo can stand without a caption.
      if (text || photo) saved.posts.push({ by, text: text ?? "", at, photo, seen: false });
    }
    save();
    draw();
    await illustrate(write.filter(({ fresh }) => fresh));
  } catch {
    // The app is not running, which the chats already say.
  } finally {
    writing = false;
  }
}

// Every file that an update still uses.
// The pictures in the updates that are up now.
export function statusPictures() {
  const posts = saved.posts.filter((post) => post.at > Date.now() - DAY);
  return {
    addresses: posts.map((post) => post.photo && photoOf(post)?.whole),
    files: posts.filter((post) => post.file).map((post) => post.file),
  };
}
export const statusFiles = () => saved.posts.filter((post) => post.file).map(({ file }) => ({ file }));

// Gives new updates a new picture. The words are up already, so nothing is lost when it fails.
async function illustrate(entries) {
  for (const { by, at } of entries) {
    const post = saved.posts.find((p) => p.by === by && p.at === at);
    if (!post?.text) continue;
    try {
      post.file = await makeStatusPicture(by, post.text, app.route());
    } catch {
      noNew = Date.now() + 6 * 3_600_000; // today's free ones may be used up; saved pictures go up meanwhile
      return;
    }
    save();
    draw();
  }
}

// Has someone post an update with a new picture right now. Resolves to why not, or to "".
export async function postPicture(by) {
  const before = saved.posts.filter((p) => p.by === by).sort(byTime).map((p) => p.text).filter(Boolean).slice(-3);
  try {
    const response = await fetch("/api/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posters: [{ id: by, before }], route: app.route() }),
    });
    const { posts, detail } = await response.json();
    if (!posts?.[0]) return detail ?? "They could not think of anything. Try again.";
    const file = await makeStatusPicture(by, posts[0].text, app.route());
    saved.posts.push({ by, text: posts[0].text, at: Date.now(), file, asked: true, seen: false });
  } catch (error) {
    return error instanceof TypeError ? "There was no connection." : error.message;
  }
  save();
  draw();
  return "";
}

// Has someone post one of their saved pictures, as it is, right now. Resolves to why not, or to "".
export async function postSaved(by) {
  const photo = pickPhoto(photosFor(personOf(by)), Math.random(), usedAt())?.id;
  if (!photo) return "None of the saved pictures is for Status. Click one to change that.";
  let text = "";
  try {
    const response = await fetch("/api/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ posters: [{ id: by, photo }], route: app.route() }),
    });
    text = (await response.json()).posts?.[0]?.text ?? "";
  } catch {
    // A picture can stand without a caption.
  }
  saved.posts.push({ by, text, at: Date.now(), photo, seen: false });
  save();
  draw();
  return "";
}

// ---- The list ----

// Everyone with something up, those with news first and then the latest.
function posters() {
  return app
    .people()
    .map((person) => ({ person, posts: showing(person.id) }))
    .filter(({ posts }) => posts.length)
    .map((entry) => ({ ...entry, fresh: entry.posts.some((p) => !p.seen) }))
    .sort((a, b) => b.fresh - a.fresh || b.posts.at(-1).at - a.posts.at(-1).at);
}

export function draw() {
  const all = posters();
  $("status-new").hidden = !all.some((entry) => entry.fresh);
  const rows = (entries, title) =>
    entries.length
      ? [
          el("h2", "label", title),
          ...entries.map(({ person, posts, fresh }) => {
            const row = personRow(app.draw, person, app.when(posts.at(-1).at));
            row.classList.add("poster");
            row.classList.toggle("fresh", fresh);
            row.addEventListener("click", () => open(person.id));
            return row;
          }),
        ]
      : [];
  const nodes = [
    ...rows(all.filter((entry) => entry.fresh), "Recent updates"),
    ...rows(all.filter((entry) => !entry.fresh), "Viewed updates"),
  ];
  if (!nodes.length) {
    const text = on("statuses")
      ? "No updates right now. People post when they feel like it, and each update is gone after 24 hours."
      : "Status updates are off. Turn them on in Settings, under Chats.";
    nodes.push(el("p", "empty", text));
  }
  $("status-list").replaceChildren(...nodes);
}

// ---- Looking at one ----

let queue = []; // [person id, its posts] in the order they are shown
let place = [0, 0]; // which person, and which of their posts

const now = () => queue[place[0]]?.[1][place[1]];

function open(id) {
  const entries = posters();
  const from = entries.findIndex(({ person }) => person.id === id);
  // Goes on to the others that are new, or already seen, whichever kind was opened.
  queue = entries
    .slice(from)
    .filter((entry) => entry.fresh === entries[from].fresh)
    .map(({ person, posts }) => [person.id, posts]);
  place = [0, Math.max(0, queue[0][1].findIndex((p) => !p.seen))];
  $("viewer-reply").value = "";
  viewer.showModal();
  show();
  $("viewer-next").focus();
}

function show() {
  const post = now();
  const person = post && personOf(post.by);
  if (!person) return viewer.close();
  post.seen = true;
  save();
  $("viewer-bars").replaceChildren(
    ...queue[place[0]][1].map((_, i) => {
      const bar = el("span", i < place[1] ? "done" : i === place[1] ? "running" : "");
      const fill = el("i");
      // Long enough to read it, and never hurried.
      fill.style.animationDuration = `${5 + post.text.length * 0.06}s`;
      if (i === place[1]) fill.addEventListener("animationend", () => move(1));
      bar.append(fill);
      return bar;
    }),
  );
  app.draw($("viewer-face"), person);
  $("viewer-name").textContent = person.name;
  $("viewer-about").textContent = `${app.when(post.at)}${post.file ? " · Picture made by AI" : ""} · ${app.describe(person)}`;
  const photo = post.file ? { note: post.file.about } : post.photo && photoOf(post);
  viewer.classList.toggle("photo", Boolean(photo));
  $("viewer-photo").hidden = !photo;
  if (photo) $("viewer-photo").removeAttribute("src"); // never the last person's picture
  // Something to see while the picture is on its way.
  const soon = post.file ? post.file.tiny : photo?.face;
  $("viewer-photo").style.background = soon ? `url("${soon}") center / cover` : "";
  if (post.file) {
    addressOf(post.file).then((address) => {
      if (address && now() === post) $("viewer-photo").src = address;
    }, () => {});
  } else if (photo) $("viewer-photo").src = photo.whole;
  $("viewer-photo").alt = photo ? photo.note || `A photo from ${person.name}` : "";
  $("viewer-text").textContent = post.text;
  $("viewer-text").style.fontSize = photo ? "1.2rem" : `${Math.max(1.4, 3 - post.text.length / 80)}rem`;
  let hue = 0;
  for (const letter of post.by + post.text) hue = (hue * 31 + letter.codePointAt(0)) % 360;
  viewer.style.setProperty("--hue", hue);
  $("viewer-reply").placeholder = `Reply to ${person.name}`;
  $("viewer-back").disabled = place[0] + place[1] === 0;
}

function move(step) {
  const [who, which] = place;
  if (queue[who][1][which + step]) place = [who, which + step];
  else if (queue[who + step]) place = [who + step, step > 0 ? 0 : queue[who + step][1].length - 1];
  else if (step > 0) return viewer.close();
  $("viewer-reply").value = "";
  show();
}

const typing = () => Boolean($("viewer-reply").value) || document.activeElement === $("viewer-reply");
const hold = () => viewer.classList.toggle("held", typing() || $("viewer-pause").ariaPressed === "true");

$("viewer-back").addEventListener("click", () => move(-1));
$("viewer-next").addEventListener("click", () => move(1));
$("viewer-close").addEventListener("click", () => viewer.close());
$("viewer-pause").addEventListener("click", () => {
  const paused = $("viewer-pause").ariaPressed !== "true";
  $("viewer-pause").ariaPressed = String(paused);
  $("viewer-pause").ariaLabel = $("viewer-pause").title = paused ? "Play" : "Pause";
  hold();
});
for (const type of ["focus", "blur", "input"]) $("viewer-reply").addEventListener(type, hold);
viewer.addEventListener("keydown", (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step || typing() || (step < 0 && $("viewer-back").disabled)) return;
  move(step);
});
viewer.addEventListener("close", () => {
  queue = [];
  if ($("viewer-pause").ariaPressed === "true") $("viewer-pause").click();
  draw();
});
$("viewer-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = $("viewer-reply").value.trim();
  const post = now();
  if (!text || !post) return;
  viewer.close();
  app.reply(post, text);
});

// ---- Starting ----

export function startStatus(hooks) {
  app = hooks;
  draw();
  $("status-panel").addEventListener("shown", draw);
  document.addEventListener("news-taken", ({ detail }) => detail.has("status") && draw());
  $("statuses").addEventListener("change", () => {
    draw();
    post();
  });
  // The chats go first, so that opening the app never makes a reply wait for these.
  setTimeout(post, 4000);
  setInterval(post, CHECK);
  setInterval(draw, 60_000);
  document.addEventListener("visibilitychange", post);
}
