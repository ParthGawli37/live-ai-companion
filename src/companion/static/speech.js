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
