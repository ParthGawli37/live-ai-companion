// The relationship between you and each person: five gauges, a level and what they remember.
//
// The model scores what you said in hidden lines at the end of its normal reply, as asked for in
// bonds.py, so keeping track costs no extra request:
//   [bond how it felt | trust 1 respect 0 compatibility 2 affection -1]
//   [remember They have a sister called Mia]
//   [plan ask how the interview went]
// In a group each starts with the name of whose it is, because nobody shares them. When a model leaves the line out, `guess` reads your
// message with a few simple rules on this computer instead.

import { takeNews } from "./news.js";

export const PARTS = [
  ["trust", "Trust"],
  ["familiarity", "Familiarity"], // not scored by the model: it comes from talking and from memories
  ["respect", "Respect"],
  ["compatibility", "Compatibility"],
  ["affection", "Affection"],
];
// Each level: its name, the average of the gauges it starts at, and what it is like. Level 0 is before the
// first chat. bonds.py has the same order.
export const LEVELS = [
  ["New", 0, "You haven't talked yet."],
  ["Stranger", 0, "First introduction. Polite but unfamiliar."],
  ["Acquaintance", 8, "Recognises your basic preferences and interests."],
  ["Familiar", 16, "Understands how you communicate and what keeps coming up."],
  ["Friendly", 26, "Conversations become more relaxed and personal."],
  ["Close Friend", 36, "Remembers important experiences and ongoing goals."],
  ["Trusted Companion", 48, "You have established trust and familiarity."],
  ["Confidant", 60, "Can discuss deeper topics and give thoughtful personal support."],
  ["Inner Circle", 72, "Strong continuity and shared history."],
  ["Special Bond", 84, "Your own way of talking and personal experiences."],
  ["Ultimate Bond", 94, "The deepest friendship there is."],
];

// What a level opens up. It closes again if you drop below it. The ones about how they talk are told
// to the model in bonds.py, under UNLOCKS.
const UNLOCKS = {
  1: ["Memories", "They start remembering what you tell them about yourself."],
  2: ["Chat colours", "Pick a colour for your messages on their contact page."],
  3: ["Nickname", "They can make up a nickname for you."],
  4: ["Green ring", "A ring around their picture."],
  5: ["Check-ins", "They ask how your goals are going without being asked."],
  6: ["Straight talk", "They tell you what others wouldn't."],
  7: ["Silver ring", "A brighter ring around their picture."],
  8: ["Inside jokes", "Running jokes that only you two get."],
  9: ["Secret hello", "A greeting that belongs to you two."],
  10: ["Gold ring", "Their picture and your XP bar turn gold."],
};
// Someone based on a real person is the hardest to win over, so their last prize is a rarer one.
const LEGENDARY = ["Legendary badge", "A rare ring and star, and bold challenges made just for you."];
export const isReal = (person) => Boolean(person.inspired_by && !person.character_from);
export const unlockAt = (person, level) => {
  if (level === 10 && isReal(person)) return LEGENDARY;
  return (person.romance && ROMANTIC[level]) || UNLOCKS[level];
};
export const PLACES = 3; // how many people can hold each limited last level at a time
export const isLimited = (person) => ["Soulmate", "Legendary Bond"].includes(person.top_level);
const ROMANTIC = { 6: ["A spark", "If she likes how you treat her, a little flirting can begin."] };
// The least effort a message can take. Someone guarded notices.
const LAZY = /^\s*(?:k+|ok(?:ay)?|h+m+|cool|nice|lol|fine|wyd|\?+|\.+|👍)[\s.!?]*$/iu;
const HARD_FROM = 48; // average from which real people warm up at half the speed

export const COLOURS_FROM = 2;
export const COLOURS = ["blue", "violet", "rose", "amber"];
export function ringAt(person, level) {
  if (level === 10) return isReal(person) ? "legendary" : "gold";
  if (level >= 7) return "silver";
  return level >= 4 ? "green" : "";
}

// The server says what the last level is called for each person.
export const titleOf = (person, level) =>
  level === LEVELS.length - 1 ? (person.top_level ?? LEVELS[level][0]) : LEVELS[level][0];

const MARGIN = 3; // how far below its start a level holds, so that it does not flicker
const MOST_NOTES = 40;
const MOST_MOMENTS = 300;
const PAUSE = 60 * 60 * 1000; // a conversation is over after an hour of silence
const LONGEST_NOTE = 160;
const PLAN_LASTS = 14 * 86_400_000; // after two weeks the moment has passed

// ---- Hidden lines in a reply ----

const OPENING = /^\[\s*(bond|remember|plan)\b/i;
const SCORED = /\|\s*(?:trust|respect|compatibility|affection)\s*[:=]?\s*[-+−–]?\d/i; // some models leave out the word "bond"

const HIDES = { test: (mark) => OPENING.test(mark) || SCORED.test(mark) };
// Some models leave out the brackets around the whole line: "bond relaxed | trust 0 respect 1".
export const BARE = /^[\s*_({<`-]*(?:[\p{L}\p{N}][\p{L}\p{N}'’ .-]{0,39}:[\s*_]*)?bond\b[\s:]*([^\n]*\|\s*(?:trust|respect|compatibility|affection)\s*[:=]?\s*[-+−–]?\d[^\n]*)\s*$/iu;
const MAYBE_BARE = /^[\s*_({<`-]*(?:$|b$|bo$|bon$|bond$|bond[\s:])/iu; // still can become one

// Takes the hidden lines out of text that is still arriving, before any of it is shown or spoken.
export class Marks {
  found = []; // { kind, body, before }, where `before` is what came earlier on the same line
  #held = "";
  #line = "";
  #bare = ""; // the start of a line that may turn out to be hidden
  #plain = false; // the line has begun to show, so the rest of it shows too
  #loose = null; // a mark that closed with nothing in it: "[remember] They live in Pune"

  push(text) {
    this.#held += text;
    let shown = "";
    const show = (part) => {
      shown += this.#sift(this.#fill(part));
      this.#line = (this.#line + part).split("\n").at(-1);
    };
    for (;;) {
      const open = this.#held.indexOf("[");
      if (open < 0) {
        show(this.#held);
        this.#held = "";
        return shown;
      }
      show(this.#held.slice(0, open));
      this.#held = this.#held.slice(open);
      // Only the closing bracket or the end of the line tells what this is.
      const end = this.#held.search(/[\]\n]/);
      const inner = this.#held.indexOf("[", 1);
      if (inner > 0 && (end < 0 || inner < end) && !OPENING.test(this.#held)) {
        show(this.#held.slice(0, inner));
        this.#held = this.#held.slice(inner);
        continue;
      }
      if (end < 0) return shown;
      const closed = this.#held[end] === "]" ? end + 1 : end;
      const mark = this.#held.slice(0, end);
      if (HIDES.test(mark)) shown += this.#sift(this.#fill("", true));
      if (!this.#take(mark)) show(this.#held.slice(0, closed));
      this.#held = this.#held.slice(closed);
    }
  }

  // Call this when the reply has ended.
  rest() {
    const left = this.#held;
    this.#held = "";
    let shown = this.#sift(this.#fill(this.#take(left) ? "" : left, true));
    if (!this.#hide(this.#bare)) shown += this.#bare;
    this.#bare = "";
    return shown;
  }

  // Keeps `mark`, which starts with a bracket, if it is a hidden line.
  #take(mark) {
    const [opening, kind] = mark.match(OPENING) ?? (SCORED.test(mark) ? ["[", "bond"] : []);
    if (!kind) return false;
    const found = { kind: kind.toLowerCase(), body: mark.slice(opening.length).trim(), before: this.#line };
    if (found.kind !== "bond" && !/[\p{L}\p{N}]/u.test(found.body)) this.#loose = { found, text: "" };
    else this.found.push(found);
    return true;
  }

  // Gives an empty mark the words after it, on its line, or below it when nothing else follows.
  // Returns what is left to show.
  #fill(part, ended = false) {
    if (!this.#loose) return part;
    const { found } = this.#loose;
    const text = (this.#loose.text += part);
    const own = text.match(/^[^\S\n]*[:*_-]*[^\S\n]*(\S[^\n]*)(\n[^]*)?$/);
    const below = text.match(/^\s*\n\s*(\S[^\n]*?)\s*$/);
    const words = own ? (own[2] !== undefined || ended) && own[1] : ended && below?.[1];
    if (!words && !ended && !/\n\s*\S[^\n]*\n/.test(text)) return "";
    this.#loose = null;
    if (!words) return text;
    this.found.push({ ...found, body: words.trim() });
    return own?.[2] ?? "";
  }

  // Holds a line back for as long as it can still be a hidden one without brackets.
  #sift(text) {
    let shown = "";
    for (const part of text.split(/(?<=\n)/)) {
      this.#bare += part;
      const whole = part.endsWith("\n");
      if (!this.#plain && !whole && MAYBE_BARE.test(this.#bare)) continue;
      if (this.#plain || !this.#hide(this.#bare)) shown += this.#bare;
      this.#bare = "";
      this.#plain = !whole && (this.#plain || part !== "");
    }
    return shown;
  }

  #hide(line) {
    const bare = line.match(BARE);
    if (!bare) return false;
    const before = line.slice(0, line.toLowerCase().indexOf("bond")); // may say who it is about
    this.found.push({ kind: "bond", body: bare[1].replace(/[\s*_)}>`\]]+$/, ""), before });
    return true;
  }
}

const SCORE = /(trust|respect|compatibility|affection)\s*[:=]?\s*([+\-−–]?)\s*(\d)(?!\d)/gi; // not the 30 of the gauges, which some models copy

// Sorts what was found by person: a Map from id to { change, why, facts }. `people` are those who
// can have spoken. With only one of them, no name is needed.
export function readMarks(found, people) {
  const read = new Map();
  const heard = []; // facts for everyone who spoke
  const alone = people.length === 1 ? people[0] : null;
  const entryOf = ({ id }) => read.get(id) ?? read.set(id, { change: null, why: "", facts: [] }).get(id);
  const named = (text) =>
    people.find((p) => {
      const start = text.replace(/^[\s*_:]+/, "").toLowerCase();
      const name = p.name.toLowerCase();
      return start.startsWith(name) && !/^[\p{L}\p{N}]/u.test(start.slice(name.length));
    });
  for (const { kind, body, before } of found) {
    if (kind === "plan") {
      const person = named(body) ?? named(before) ?? alone;
      const plan = body.replace(/^[\s:]+/, "");
      const own = person && named(body) ? plan.slice(person.name.length).replace(/^[\s:]+/, "") : plan;
      // Some models copy the words of the form, or say that there is none.
      if (person && own && !/^(?:<|one short intention|(?:one )?short fact\b|none\b|nothing\b|no plan\b)/i.test(own)) entryOf(person).plan = own.slice(0, LONGEST_NOTE);
      continue;
    }
    if (kind === "remember") {
      // The name in front of "Mia: likes tea" says who is meant, which is no part of the fact.
      const fact = body.replace(/^[\s:]*(?:\p{Lu}[\p{L}'’ ]{0,30}:\s*)?/u, "").trim().slice(0, LONGEST_NOTE);
      if (fact && !/^<?one short fact\b/i.test(fact)) heard.push([named(body) ?? alone, fact]);
      continue;
    }
    const sides = body.split("|");
    const scores = sides.findIndex((side) => side.search(SCORE) >= 0);
    const person = named(body) ?? named(before) ?? alone;
    if (scores < 0 || !person) continue;
    const change = {};
    for (const [, word, sign, digit] of sides[scores].matchAll(SCORE)) {
      change[word.toLowerCase()] = Math.min(3, Number(digit)) * (sign && sign !== "+" ? -1 : 1);
    }
    const entry = entryOf(person);
    // Some models score someone after each of their lines. The strongest feeling counts.
    for (const [part, step] of Object.entries(change)) {
      entry.change ??= {};
      if (Math.abs(step) >= Math.abs(entry.change[part] ?? 0)) entry.change[part] = step;
    }
    let why = sides.filter((_, i) => i !== scores).join("|").trim();
    if (named(why)) why = why.replace(/^[\s*_:]+/, "").slice(person.name.length).replace(/^[\s*_:,]+/, "");
    // Some models copy the words of the form instead of filling it in.
    entry.why ||= why.replace(/^<?how it felt>?:?\s*|[<>]/gi, "").slice(0, 100);
  }
  for (const [person, fact] of heard) {
    for (const entry of person ? [entryOf(person)] : read.values()) entry.facts.push(fact);
  }
  return read;
}

// ---- A simple reading, for when the model gave none ----

export function guess(text) {
  const change = {};
  if (/\b(?:ha(?:ha)+|lol|lmao)\b|😂|🤣/i.test(text)) change.compatibility = 1;
  if (/\b(?:thanks|thank you|sorry|to be honest|i feel|i'm (?:sad|scared|worried|nervous|proud))\b/i.test(text)) change.trust = 1;
  if (/\?/.test(text) && text.length > 25) change.respect = 1;
  if (/\bshut up\b|\bi hate you\b|\byou(?:'re| are)(?: so| such an?| an?)? (?:stupid|idiot|dumb|useless|boring)\b/i.test(text)) {
    Object.assign(change, { trust: -1, respect: -2, affection: -1 });
  }
  return change;
}

// Sentences that tell something lasting about you, kept in your own words. Questions tell nothing.
const ABOUT_YOU = [
  /\bmy (?:name|birthday|exam|wedding|job|boss|dream|goal|girlfriend|boyfriend|wife|husband|partner|sister|brother|mom|mum|mother|dad|father|son|daughter|kids?|friend|dog|cat|favou?rite)\b/i,
  /\bi(?:'m| am) (?:learning|studying|working (?:on|at|as|in)|from|allergic|training|saving|moving|getting married|afraid of|scared of|into)\b/i,
  /\bi (?:live in|work (?:at|as|in|for)|study|love|hate|really like|grew up|play|got (?:the|a) (?:new )?job|want to (?:be|become|learn|build))\b/i,
];
const SECRET = /\d{4,}|\b(?:password|passcode|pin|otp|cvv)\b/i;

export function noticed(text) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 10 && line.length <= LONGEST_NOTE - 11 && !line.endsWith("?"))
    .filter((line) => !SECRET.test(line) && !/\b(?:i love you|i hate you)\b/i.test(line) && ABOUT_YOU.some((rule) => rule.test(line)))
    .slice(0, 1)
    .map((line) => `You said: ${line}`);
}

// ---- The relationships ----

function load() {
  try {
    return JSON.parse(localStorage.getItem("bonds")) ?? {};
  } catch {
    return {};
  }
}

const bonds = load();
takeNews("bonds", bonds, load);

function save() {
  try {
    localStorage.setItem("bonds", JSON.stringify(bonds));
  } catch {
    // Storage is full or blocked. It still works until the page closes.
  }
}

const inRange = (value) => Math.min(100, Math.max(0, value));

// `times` is when you wrote to them before there were relationships, so that you don't start from
// nothing with people you already know.
function fresh(times = []) {
  const head = Math.min(15, times.length / 8);
  const parts = Object.fromEntries(PARTS.map(([id]) => [id, head]));
  const talks = times.filter((at, i) => !i || at - times[i - 1] > PAUSE).length;
  const bond = { parts, level: 0, notes: [], moments: [], last: null, talks, first: times[0] ?? 0, seen: times.at(-1) ?? 0 };
  if (times.length) bond.level = levelFor(scoreOf(bond), 0);
  return bond;
}

export const scoreOf = ({ parts }) => PARTS.reduce((sum, [id]) => sum + parts[id], 0) / PARTS.length;

// `highest` is lower than the last level while all its places are taken.
export function levelFor(score, now, highest = LEVELS.length - 1) {
  const reached = Math.min(highest, LEVELS.findLastIndex(([, from]) => score >= from));
  if (reached >= now) return reached;
  return Math.max(reached, Math.min(now, LEVELS.findLastIndex(([, from]) => score >= from - MARGIN)));
}

export const bondOf = (id, times) => bonds[id] ?? fresh(times);

// How far you are from this level to the next, from 0 to 1000.
export function xpOf({ level }, score) {
  const from = LEVELS[level][1];
  const to = LEVELS[level + 1]?.[1] ?? 100;
  return Math.round(1000 * Math.min(1, Math.max(0, (score - from) / (to - from || 1))));
}

const FALLBACK = {
  trust: ["Trust grew", "Trust took a knock"],
  respect: ["They liked how you put that", "That cost you some respect"],
  compatibility: ["You two clicked", "That didn't land"],
  affection: ["You grew closer", "They pulled back a little"],
};

// Updates a relationship after a reply. Returns the new level when it changed, or null.
export function learn(id, { change, why = "", facts = [], plan = "", said = "", times, person = {}, full = false, at = Date.now() }) {
  const bond = (bonds[id] ??= fresh(times));
  const plainly = guess(said);
  // Small models can miss an insult, and praise from a model never makes up for one.
  const wanted = { ...(change && !(plainly.respect < 0 && !Object.values(change).some((step) => step < 0)) ? change : plainly) };
  if (person.guarded && LAZY.test(said) && !Object.values(wanted).some((step) => step < 0)) {
    for (const part of Object.keys(wanted)) wanted[part] = 0;
    wanted.affection = -1;
  }
  const fair = Object.entries(change ?? {}).every(([part, step]) => wanted[part] === step); // else the reason is wrong
  const before = { ...bond.parts };
  const scoreBefore = scoreOf(bond);
  const ease = person.guarded || (isReal(person) && scoreBefore >= HARD_FROM) ? 0.5 : 1;
  const raise = (part, step) => {
    // Every step up is harder than the last one.
    bond.parts[part] = inRange(bond.parts[part] + step * ease * (1 - bond.parts[part] / 100));
  };
  for (const [part, step] of Object.entries(wanted)) {
    if (step > 0) raise(part, step * 1.2);
    else bond.parts[part] = inRange(bond.parts[part] + step * (person.guarded ? 2.5 : 1.5));
  }
  // Familiarity only grows: with every reply, a new conversation and each thing they learn about you.
  const starts = at - bond.seen > PAUSE;
  if (starts) bond.talks += 1;
  bond.first ||= at;
  bond.seen = at;
  raise("familiarity", starts ? 2.5 : 0.8);
  const same = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  for (const fact of facts.length ? facts.slice(0, 3) : noticed(said)) {
    if (bond.notes.some((note) => same(note.text) === same(fact))) continue;
    bond.notes.push({ at, text: fact });
    raise("familiarity", 3);
  }
  bond.notes.splice(0, bond.notes.length - MOST_NOTES);
  if (plan) bond.plan = { at, text: plan };
  const moved = Object.fromEntries(PARTS.map(([part]) => [part, bond.parts[part] - before[part]]));
  const by = scoreOf(bond) - scoreBefore;
  bond.last = { at, by, parts: moved };

  const [biggest, step] = Object.entries(wanted).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0] ?? [];
  if (step) bond.moments.push({ at, by, parts: moved, text: (fair ? why : "") || FALLBACK[biggest][step > 0 ? 0 : 1] });
  const level = levelFor(scoreOf(bond), bond.level, full ? LEVELS.length - 2 : undefined);
  const changed = level !== bond.level;
  if (changed) bond.moments.push({ at, by: level - bond.level, level });
  bond.level = level;
  bond.best = Math.max(bond.best ?? 0, level);
  bond.moments.splice(0, bond.moments.length - MOST_MOMENTS);

  save();
  return changed ? level : null;
}

export function forgetNote(id, note) {
  const notes = bonds[id]?.notes ?? [];
  if (notes.includes(note)) notes.splice(notes.indexOf(note), 1);
  save();
}

export function forgetPlan(id) {
  delete bonds[id]?.plan;
  save();
}

// Steps back from the last level to the one before, so that someone else can have the place.
export function giveUpPlace(id) {
  const bond = bondOf(id);
  const less = Math.min(1, 90 / scoreOf(bond));
  for (const [part] of PARTS) bond.parts[part] *= less;
  bond.level = LEVELS.length - 2;
  save();
}

export function resetBond(id) {
  bonds[id] = fresh();
  save();
}

export function eraseBond(id) {
  delete bonds[id];
  save();
}

// The highest level ever reached, which stays when the level drops.
export const bestOf = (id, times) => {
  const bond = bondOf(id, times);
  return Math.max(bond.best ?? 0, bond.level);
};

// What the server needs to know to answer in character.
export function forServer(id, times) {
  const { parts, level, notes, plan } = bondOf(id, times);
  const scores = Object.fromEntries(PARTS.map(([part]) => [part, Math.round(parts[part])]));
  const mind = plan && Date.now() - plan.at < PLAN_LASTS ? { plan: plan.text } : {};
  return { ...scores, level, notes: notes.map((note) => note.text), ...mind };
}
