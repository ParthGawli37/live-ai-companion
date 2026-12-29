// How a chat stays readable: no stray marks in what someone wrote, time to read each message in a
// group, and quiet when you ask for it.

// ---- Stray marks ----

// Models sometimes write their instructions into the text: "i was about to... [voice] think", or a
// lone "bold" after the last sentence. Sounds such as [laughs] belong in voice messages only.
const NOISE = /(?<![\p{L}\p{N}\])])\[\/?(?:(?:is |still )?(?:typing|recording)|voice(?: ?(?:message|note))?|text(?:ing)?|typed|message|bold|italics?|caps|emoji|pauses?|beat|react\b[^\]\n]*)(?:\.{3}|…)?\](?!\():?/giu;
const SOUND = /(?<![\p{L}\p{N}\])])\[(?:\p{L}+ ){0,2}(?:laugh|chuckl|giggl|sigh|gasp|whisper|snort|groan|cough|sniff|yawn|hum|clears|scoff)\p{L}*(?: \p{L}+){0,2}\](?!\()/giu;
const LONE = /(?<=[.!…"”)]|\p{Extended_Pictographic}\uFE0F?)\s+[*_]*(?:bold|italics?)[*_]*$/u;

export function tidy(text, { voice = false } = {}) {
  if (!text || text.includes("```")) return text;
  let clean = text.replace(NOISE, " ");
  if (!voice) clean = clean.replace(SOUND, " ");
  clean = clean.replace(LONE, "");
  if (clean === text) return text;
  return clean.replace(/[ \t]{2,}/g, " ").replace(/ +(?=[.,!?…](?:\s|$))/g, "").trim();
}

// Cleans the messages saved before marks were removed. A message that was nothing but a mark goes.
export function tidyChats(chats) {
  for (const chat of Object.values(chats)) {
    if (!Array.isArray(chat?.log)) continue;
    chat.log = chat.log.filter((m) => {
      if (m.quote?.by && m.quote.text) m.quote.text = tidy(m.quote.text);
      if (m.role !== "assistant" || !m.text) return true;
      m.text = tidy(m.text, { voice: Boolean(m.voice) });
      return Boolean(m.text || m.file || m.voice);
    });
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
export function most({ calm = false, nudge = null, photo = false, said = "" } = {}) {
  if (/\b(?:every(?:one|body)|all of you|each of you|you all|y'all|sab(?:hi)?)\b/i.test(said)) return calm ? 4 : 6;
  return calm || nudge || photo ? 2 : 3;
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
