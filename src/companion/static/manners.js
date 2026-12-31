// How a chat stays readable: no stray marks in what someone wrote, time to read each message in a
// group, and quiet when you ask for it.

import { BARE } from "./bonds.js";

// ---- Stray marks ----

// Models sometimes write their instructions into the text: "i was about to... [voice] think", or a
// lone "bold" after the last sentence. Sounds such as [laughs] belong in voice messages only.
const NOISE = /(?<![\p{L}\p{N}\])])\[\/?(?:(?:is |still )?(?:typing|recording)|voice(?: ?(?:message|note))?|text(?:ing)?|typed?|types|message|bold|italics?|caps|emoji|pauses?|beat|react\b[^\]\n]*)(?:\.{3}|…)?\](?!\():?/giu;
const SOUND = /(?<![\p{L}\p{N}\])])\[(?:\p{L}+ ){0,2}(?:laugh|chuckl|giggl|sigh|gasp|whisper|snort|groan|cough|sniff|yawn|hum|clears|scoff|happ|excit|thrill|sad|angry|annoy|irritat|furious|nervous|tender|gentl|soft|quiet|teas|playful|sarcas|worried|tired|proud|surpris|shock|calm|warm|serious)\p{L}*(?:,? \p{L}+){0,3}\](?!\()/giu;
const LONE = /(?<=[.!…"”)]|\p{Extended_Pictographic}\uFE0F?)\s+[*_]*(?:bold|italics?)[*_]*$/u;

// The same in round brackets or stars. Fewer words, because people write "(text)" and "*bold*" themselves.
const ROUND = /(?<![\p{L}\p{N}\])])(?:\(\/?(?:(?:is |still )?typing|types?|typed|texting|(?:is )?recording|voice(?: ?(?:message|note))?|text message|status)(?:\.{3}|…)?\)|\*(?:is |still )?(?:typing|recording|voice(?: ?(?:message|note)))(?:\.{3}|…)?\*):?/giu;

// Such a mark between a name and what they say: "Tony (voice): hi".
const NAMED = /^([\s*_]*\p{L}[^:\n()[\]]{0,58}?)\s*[([](voice(?: ?(?:message|note))?|(?:is )?typing|types?|typed|text(?:ing)?|recording|status)(?:\.{3}|…)?[)\]]([*_]*:[*_]*)\s*/iu;
export const afterName = (line) =>
  line.replace(NAMED, (_, name, mark, colon) => `${name}${colon} ${/^voice/i.test(mark) ? "[voice] " : ""}`);

// A status update of their own at the end of a chat message, and what is left of a mark that was taken
// out of the middle of one, such as "(status: )" and "* *".
const POSTED = /[*_]*(?:\(\s*status(?: update)?\s*:[^()\n]*\)|\[\s*(?:new |my )?status(?: update)?\b[^\]\n]*\](?!\())[*_]*|^[ \t*_>]*(?:new |my |📸 ?|📢 ?)?status update[*_ ]*:[^\n]*$/gimu;
const HOLLOW = /(?<![\p{L}\p{N}*_])([*_]{1,3})[^\S\n]*\1(?![\p{L}\p{N}*_])/gu;

// ---- Private thoughts ----

// Some models write down what they think first: "[thinking] he said..." or "<think>...</think>".
const THINKS = /^[\s*_>]*(?:<think(?:ing)?>|[[(](?:thinking|thoughts?|internal(?: thoughts?)?|inner (?:monologue|thoughts?)|reasoning)(?:\.{3}|…)?[\])][*_]*:?|(?:thinking|(?:internal |inner )thoughts?|inner monologue)[*_]*:)/iu;
const THOUGHT = /^[\s\S]*(?:<\/think(?:ing)?>|[[(]\/(?:thinking|thoughts?|reasoning)[\])])/iu; // up to where it ends

// A line about the person instead of to them, such as "he told me his name is Parth".
const ABOUT = /^[\s*_(-]*(?:(?:ok(?:ay)?|so|hmm+|well|alright)[,. ]+)*(?:(the user)|he|she|they|user)(?:['’]s)?\s+(?:just |also |has |have |is |was )*(?:told me|said|says|mentioned|shared|asked|asks|wants?|wrote|introduced|likes?|lives?|works?|sharing|asking|telling)\b/iu;
// Then "he" may well be someone the two of them talk about.
const SOMEONE = /\b(?:s?he|they|him|hers?|his|them|their|who|boss|friends?|brothers?|sisters?|mom|mum|mother|dad|father|parents?|teacher|guy|girl|boy|man|woman|wife|husband|son|daughter|boyfriend|girlfriend|uncle|aunt|cousin|people)\b/iu;
const SMALL = new Set("the and that this you your for was are with what have has had not but about said told says just also they his her him she".split(" "));
const wordsOf = (text) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !SMALL.has(word)));

// Whether a line is a note the model made on what you just `said`.
export function isNote(line, said = "") {
  const about = line.match(ABOUT);
  if (!about) return false;
  if (about[1]) return true;
  if (/\?\W*$/.test(line) || SOMEONE.test(said)) return false;
  const yours = wordsOf(said);
  const enough = /\b(?:told me|said|mentioned|shared)\s+(?:that\s+)?(?:his|her|their|he|she|they)\b/iu.test(line) ? 1 : 2;
  return [...wordsOf(line)].filter((word) => yours.has(word)).length >= enough;
}

// Takes the thoughts out of a reply, given line by line.
export class Thoughts {
  dropped = false;
  #open = false; // inside <think>, which can go on for many lines
  #next = false; // the mark stood alone, so the thought is on the next line

  // Returns what is left of the line. In something spoken, [thinking] is a way to say it.
  push(line, { voice = false } = {}) {
    if (this.#open || THOUGHT.test(line)) {
      this.dropped = true;
      if (!THOUGHT.test(line)) return "";
      this.#open = this.#next = false;
      return line.replace(THOUGHT, "").trimStart();
    }
    if (this.#next && line.trim()) {
      this.#next = false;
      return "";
    }
    const mark = line.match(THINKS)?.[0];
    if (!mark || (voice && !mark.includes("<"))) return line;
    this.dropped = true;
    if (mark.includes("<")) this.#open = true;
    else this.#next = !line.slice(mark.length).trim();
    return "";
  }
}

export function tidy(text, { voice = false } = {}) {
  if (!text || text.includes("```")) return text;
  const thoughts = new Thoughts();
  let clean = text
    .split("\n")
    .flatMap((line) => {
      const left = thoughts.push(line, { voice });
      return left || !line ? [left] : [];
    })
    .filter((line) => !BARE.test(line))
    .join("\n")
    .replace(NOISE, " ")
    .replace(ROUND, " ")
    .replace(POSTED, " ");
  if (!voice) clean = clean.replace(SOUND, " ");
  if (clean !== text) clean = clean.replace(HOLLOW, " ");
  clean = clean.replace(/(?<=\S) \* \*(?= \S)/g, "").replace(LONE, "");
  if (clean === text) return text;
  return clean.replace(/[ \t]{2,}/g, " ").replace(/ +(?=[.,!?…](?:\s|$))/g, "").trim();
}

// Whether someone sends the very same line again. Models copy one of their own lines now and then.
export function saidBefore(text, by, before) {
  const same = (words) => words.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const now = same(text);
  if (now.split(" ").length < 4) return false; // "sounds good to me" is the shortest that counts
  return before.slice(-30).some((m) => m.role === "assistant" && m.by === by && m.text && same(m.text) === now);
}

// Cleans the messages saved before marks were removed. A message that was nothing but a mark goes.
export function tidyChats(chats) {
  for (const chat of Object.values(chats)) {
    if (!Array.isArray(chat?.log)) continue;
    let said = "";
    const thoughts = new Thoughts();
    chat.log = chat.log.filter((m) => {
      if (m.role === "user") said = m.text ?? "";
      if (m.quote?.by && m.quote.text) m.quote.text = tidy(m.quote.text);
      if (m.role !== "assistant" || !m.text) return true;
      if (!m.voice && isNote(m.text, said)) return false;
      m.text = tidy(thoughts.push(m.text, { voice: Boolean(m.voice) }), { voice: Boolean(m.voice) });
      return Boolean(m.text || m.file || m.voice);
    });
    chat.log = chat.log.filter((m, i, all) =>
      m.role !== "assistant" || !m.text || m.file || m.voice || m.starred || m.pin || m.forwarded || !saidBefore(m.text, m.by, all.slice(0, i)),
    );
  }
  return chats;
}

// ---- Openings ----

// "actually, " or "okay, okay, " or "dude!! " at the start of a line.
const OPENING = /^((\p{L}[\p{L}'’]*)(?:,? \2)*)(?:,|[!.…]+)\s+(?=\S)/iu;
const opening = (text) => text.match(OPENING)?.[2].toLowerCase();

// Takes the first word off a line if this person's last few messages began with it too.
export function freshStart(text, before) {
  const word = opening(text);
  if (!word || !before.some((old) => opening(old) === word)) return text;
  return text.replace(OPENING, "");
}

// ---- Pace ----

export const CALM_FOR = 12 * 3_600_000; // how long a group stays slower after you asked for it

// How long someone types `text` on a phone: about six letters a second, which is a quick typist.
export const typingFor = (text) => Math.min(14_000, 1200 + 165 * text.length);

// How long after the last message the next one comes in a group: time to read the last one, then
// to type this one. `last` is empty for the first answer.
export function gap(last, text, calm = false) {
  const reading = last ? Math.min(6000, 1000 + 55 * last.length) : 700;
  return reading * (calm ? 2 : 1) + typingFor(text);
}

// The most messages in one answer of a group, not counting reactions.
export function most({ calm = false, nudge = null, photo = false, help = false, said = "" } = {}) {
  if (help && !nudge) return calm ? 2 : 4;
  if (/\b(?:every(?:one|body)|all of you|each of you|you all|y'all|sab(?:hi)?)\b/i.test(said)) return calm ? 4 : 6;
  return calm || nudge || photo ? 2 : 3;
}

// ---- Real requests ----

export const HELPS_FOR = 30 * 60_000; // how long after a request the answers may still belong to it

const WORK = "plan|schedule|organi[sz]e|decide|choose|pick|discuss|debate|argue|compare|solve|fix|build|prepare|write|draft|improve|review|explain|teach|learn|figure out|work out|brainstorm|calculate|design|budget|summari[sz]e|suggest|recommend|list|find|debug|translate|research";
const HELP = [
  /(?<!(?:don['’]t|stop|no) )\b(?:debat(?:e|ing)|both sides|for and against|devil['’]?s advocate|bahas karo)\b/i,
  /\b(?:help (?:me|us)|need (?:your |some |a )?(?:help|advice|suggestions?|ideas?)|any (?:ideas|advice|suggestions|tips)|advise me|give (?:me|us) (?:some |a |an |your )?(?:plan|advice|ideas?|suggestions?|tips|steps|list|schedule|opinion)|pros and cons|step by step)\b/i,
  new RegExp(`\\b(?:can|could|will|would) (?:you|u|someone|anyone|we)(?: guys| all| please| pls)* (?:${WORK})\\b`, "i"),
  new RegExp(`\\b(?:let['’]?s|lets|we (?:need|have) to|i (?:need|have|want) to|i(?:['’]m| am) trying to|please|pls|plz) (?:${WORK})\\b`, "i"),
  new RegExp(`^\\W*(?:[\\p{L}]+,? ){0,2}(?:${WORK}) (?:me|us|it|this|a|an|the|my|our|for|how|what|which|whether|between|about)\\b`, "iu"),
  /\b(?:plan (?:it|this|that) (?:out )?for me|for me to (?:follow|start)|(?:what|which|where|how)(?: \p{L}+)? (?:should|shall|do|can) (?:i|we)\b(?! (?:care|know|say)\b)|should (?:i|we) \p{L}+.* or )/iu,
  /\b(?:madad (?:karo|kar do|chahiye)|help (?:karo|kar do|chahiye|pahije)|plan (?:banao|bana do|karo|kar do)|(?:kya|kaise|kaisa) kar(?:u|oon|na chahiye)|batao kaise|samjhao|madat kara?)\b/i,
];

// Whether a message asks for something to be done or worked out, and is not just chat.
export const asksForHelp = (text) => Boolean(text) && HELP.some((one) => one.test(text));

const isStep = (line) => /^\s*(?:[-•*–]|\d{1,2}[.)])\s+\S/.test(line);

// Puts the steps of a list back into the message they belong to, because each line is otherwise a
// message of its own. `belongs` tells whether a line goes with the one before. A message comes out
// once the next one has shown that it is complete.
export class Lists {
  #held = null;
  #belongs;

  constructor(belongs = isStep) {
    this.#belongs = belongs;
  }

  push(line) {
    if (this.#held !== null && !this.#held.includes("```") && this.#belongs(line)) {
      this.#held += `\n${line.trim()}`;
      return [];
    }
    const done = this.rest();
    this.#held = line;
    return done;
  }

  rest() {
    const done = this.#held === null ? [] : [this.#held];
    this.#held = null;
    return done;
  }
}

// ---- Stop ----

const STOP = /\b(?:stop(?: (?:it|talking|texting|typing|writing|messaging|spamming))?|slow(?: it)? down|slower|slow|wait|hold on|hang on|pause|shut up|be quiet|quiet|silence|shh+|enough|calm down|chill|relax|one at a time|too (?:fast|many|much)(?: (?:messages|texts))?|give me (?:a )?(?:sec|second|minute|moment)|let me read|ruk(?:o|iye|ja|jao)?|bas|chup|dheere|thamba|thamb|shant)\b/gi;
const FILLER = /\b(?:guys|everyone|everybody|all|of|you|u|are|r|re|is|going|this|that|it|its|way|just|please|pls|plz|now|hey|ok|okay|bro|bros|dude|dudes|boys|girls|friends|yaar|bhai|zara|thoda|karo|raho|ho|jao|oh|my|god|omg|a|bit|for|so|and|the|sec|second|minute|moment|talking|texting|typing|messages|texts|i|can|cant|can't|not|read|follow|keep|up)\b/gi;

// Whether a message only asks the others to stop or slow down. "stop by the shop" and "don't stop"
// do not.
export function asksToStop(text, names = []) {
  if (!text || /\b(?:don['’]?t|do not|never|can['’]?t wait|cannot wait)\b.*\b(?:stop|slow|wait|chill)\b/i.test(text)) return false;
  let left = text.replace(STOP, "");
  if (left === text) return false;
  for (const name of names) left = left.replaceAll(new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "giu"), "");
  return !/[\p{L}\p{N}]/u.test(left.replace(FILLER, "").replace(/['’](?:re|s)\b/g, ""));
}

// Whether a message lets them talk normally again.
export const asksToGoOn = (text) =>
  /^\W*(?:(?:ok|okay|now|guys|you can|please)\W+)*(?:go on|carry on|continue|resume|keep going|speed up|faster|start again|talk again)\b/i.test(text ?? "");
