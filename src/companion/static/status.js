// The Status tab: short updates that people post, which disappear after a day.
import { el } from "./format.js";
import { personRow } from "./panels.js";
import { DAY, due, photosFor, pickPhoto } from "./schedule.js";
import { on } from "./settings.js";

const $ = (id) => document.getElementById(id);
const viewer = $("viewer");
const CHECK = 20 * 60_000; // how often to see whether someone should post
const REMEMBERED = 7 * DAY; // older posts are kept this long so nobody repeats themselves

// { posts: [{ by, text, at, seen }], handled: { key: time } }
const saved = (() => {
  try {
    return { posts: [], handled: {}, ...JSON.parse(localStorage.getItem("status")) };
  } catch {
    return { posts: [], handled: {} };
  }
})();
let app = {}; // people(), draw(node, person), describe(person), route(), when(at), reply(post, text)
let writing = false;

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

async function post() {
  if (writing || document.hidden || !on("statuses")) return;
  const { write, skip } = due(app.people(), Date.now(), saved.handled);
  for (const { key, at } of skip) saved.handled[key] = at;
  if (!write.length) return save();
  writing = true;
  try {
    const lately = (id) => saved.posts.filter((p) => p.by === id).sort(byTime).map((p) => p.text).filter(Boolean).slice(-3);
    const used = new Set(saved.posts.map((p) => p.photo));
    for (const one of write) one.photo = pickPhoto(photosFor(personOf(one.by)).filter((p) => !used.has(p.id)), one.key)?.id;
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
  } catch {
    // The app is not running, which the chats already say.
  } finally {
    writing = false;
  }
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
  $("viewer-about").textContent = `${app.when(post.at)} · ${app.describe(person)}`;
  const photo = post.photo && photoOf(post);
  viewer.classList.toggle("photo", Boolean(photo));
  $("viewer-photo").hidden = !photo;
  if (photo) $("viewer-photo").src = photo.whole;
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
