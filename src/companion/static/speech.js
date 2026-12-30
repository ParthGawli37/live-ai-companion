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

// ---- Feeling ----

const SOUND = /laugh|chuckl|giggl|sigh|gasp|snort|groan|cough|sniff|yawn|clears/i;

// In a call each sentence goes to the voice alone, so the feeling of the one before goes along.
// Returns the text for the voice and the feeling that the next one starts with.
export function withFeeling(text, before = "") {
  const feelings = (text.match(/\[[^\]]+\]/g) ?? []).filter((mark) => !SOUND.test(mark));
  const starts = feelings.length && text.trimStart().startsWith(feelings[0]);
  return [before && !starts ? `${before} ${text}` : text, feelings.at(-1) ?? before];
}

// ---- Speed ----

// People say about four syllables a second when they talk to each other. The voices are often
// faster, and Fish Audio's free model has no setting for it, so the page plays them slower.
const SYLLABLES = 4.1;
export const SLOWEST = 0.9; // any slower and it sounds stretched, like a machine

// Vowels in a row are one syllable. In scripts such as Hindi's, a letter is about one.
const syllables = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").match(/[aeiouy]+|\p{Lo}|\d/giu)?.length ?? 0;

// How many seconds a person would take to say this. `pace` is their own: 1.1 talks a bit faster.
export function naturalSeconds(text, pace = 1) {
  const sounds = (text.match(/\[[^\]]*\]/g) ?? []).filter((mark) => SOUND.test(mark)).length; // such as [laughs]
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

// ---- Getting a voice ----

const wait = (ms, signal) =>
  new Promise((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });

// Has a personality say something, as { blob, pace }. Phones lose the connection for a moment and the
// free voices are sometimes busy, so it tries again after each of the `waits` (ms). An error with
// `lasting` will not go away by itself, such as a missing key. With the `id` of a message the server
// makes the sound only once and keeps it.
export async function getSpeech(text, personality, { signal, waits = [], limit = 45_000, id } = {}) {
  for (let i = 0; ; i++) {
    const late = AbortSignal.timeout(limit);
    try {
      const response = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, personality, id }),
        signal: signal ? AbortSignal.any([signal, late]) : late,
      });
      if (!response.ok) {
        const { reason = "The voice could not be made", lasting = response.status < 429 } = await response.json().catch(() => ({}));
        throw Object.assign(new Error(reason), { lasting });
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("The voice came back empty");
      return { blob, pace: Number(response.headers.get("X-Pace")) || 1 };
    } catch (error) {
      if (late.aborted && !signal?.aborted) throw new Error("The voice took too long");
      if (signal?.aborted || error.lasting || i >= waits.length) {
        if (error instanceof TypeError) throw new Error("The connection was lost");
        throw error;
      }
      await wait(waits[i], signal);
    }
  }
}
