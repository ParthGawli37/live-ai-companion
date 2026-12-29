// Turns a reply that is still arriving into sentences that can be spoken one by one.

const END = /[.!?…]+["'”’)\]]*(?=\s)|\n+/g;
const NOT_AN_END = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|vs|e\.g|i\.e)\.$/i;

// Returns the finished sentences and the text left over.
export function takeSentences(text, final = false) {
  const sentences = [];
  let from = 0;
  for (const match of text.matchAll(END)) {
    const to = match.index + match[0].length;
    const sentence = text.slice(from, to).trim();
    if (NOT_AN_END.test(sentence)) continue;
    if (sentence) sentences.push(sentence);
    from = to;
  }
  const rest = text.slice(from).trimStart();
  if (!final) return [sentences, rest];
  if (rest.trim()) sentences.push(rest.trim());
  return [sentences, ""];
}

// What goes to the voice: sounds in brackets stay, because Fish Audio performs them.
export const spoken = (text) =>
  text.replace(/[*_#`~<>]|\p{Extended_Pictographic}|\u{FE0F}|\u{200D}/gu, "").replace(/\s+/g, " ").trim();

// What is shown and remembered.
export const captions = (text) => spoken(text.replace(/\[[^\]]*\]/g, ""));

// The words that have been said once this part of the sound, from 0 to 1, has been heard.
export function soFar(text, part) {
  const words = text.split(" ");
  return words.slice(0, Math.max(1, Math.ceil(words.length * part))).join(" ");
}

// ---- Speed ----

// People say about four syllables a second when they talk to each other. The voices are often
// faster, and Fish Audio's free model has no setting for it, so the page plays them slower.
const SYLLABLES = 4.1;
const SLOWEST = 0.75; // any slower and it sounds stretched

// Vowels in a row are one syllable. In scripts such as Hindi's, a letter is about one.
const syllables = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").match(/[aeiouy]+|\p{Lo}|\d/giu)?.length ?? 0;

// How many seconds a person would take to say this. `pace` is their own: 1.1 talks a bit faster.
export function naturalSeconds(text, pace = 1) {
  const count = (pattern) => text.match(pattern)?.length ?? 0;
  const sounds = count(/\[[^\]]*\]/g); // such as [laughs]
  const words = captions(text);
  const stops = words.match(/[.!?…]+(?=\s)/g)?.length ?? 0;
  const commas = words.match(/[,;:](?=\s)/g)?.length ?? 0;
  return (syllables(words) / SYLLABLES + 0.4 * stops + 0.15 * commas + 0.7 * sounds) / pace;
}

// The speed to play a sound at, so that `seconds` of it become as long as a person would take.
export const playSpeed = (seconds, natural) => Math.max(SLOWEST, Math.min(1, seconds / (natural || seconds)));

// Where the talking in a sound starts and ends, in seconds, without the silence around it.
export function edges(samples, rate) {
  const loudest = samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  const isSound = (x) => Math.abs(x) > loudest * 0.03;
  const from = samples.findIndex(isSound);
  let to = samples.length;
  while (to > from && !isSound(samples[to - 1])) to -= 1;
  return from < 0 ? [0, samples.length / rate] : [from / rate, to / rate];
}
