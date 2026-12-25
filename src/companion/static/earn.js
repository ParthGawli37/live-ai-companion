// What the levels of a relationship open, and how a moment for a card is picked without a model.
export const TOP = 10;
export const RARITIES = [
  [10, "Legendary"],
  [8, "Epic"],
  [6, "Rare"],
  [4, "Uncommon"],
  [1, "Common"],
];
export const rarity = (level) => RARITIES.find(([from]) => level >= from)[1];

// Levels that were reached but whose rewards were not opened yet, lowest first.
export function waiting(best, opened) {
  return Array.from({ length: Math.max(0, Math.min(best, TOP) - opened) }, (_, i) => opened + 1 + i);
}

// The room, adventure or power that opens at exactly this level, as [kind, place in its list, item].
export function openedAt(level, gives) {
  for (const kind of ["rooms", "stories", "powers"]) {
    const at = gives[kind].findIndex((item) => item.level === level);
    if (at >= 0) return [kind, at, gives[kind][at]];
  }
  return null;
}

// How many things are open: the cards, and every room, adventure and power up to this level.
export const countOpen = (cards, level, gives) =>
  cards + ["rooms", "stories", "powers"].reduce((sum, kind) => sum + gives[kind].filter((i) => i.level <= level).length, 0);

const CODE = /```|https?:/;
export const fits = (text) => text.length >= 8 && text.length <= 240 && !CODE.test(text) && /\p{L}{2}/u.test(text);

// How well a line would look on a card: some length, some feeling, something you reacted to.
function appeal({ text, reaction }) {
  let score = Math.min(text.length, 110) / 110;
  if (text.length > 170) score -= 0.4;
  if (/[!…]|\b(?:never|always|love|hate|honestly|remember|proud)\b|haha/i.test(text)) score += 0.4;
  if (/\p{Extended_Pictographic}/u.test(text)) score += 0.2;
  if (text.endsWith("?")) score -= 0.3;
  return score + (reaction ? 0.8 : 0);
}

// Places in `lines` ({ mine, text, reaction }) of the best `count` lines they said, best first.
export const pickMoments = (lines, count) =>
  lines
    .map((line, at) => ({ at, line }))
    .filter(({ line }) => !line.mine && fits(line.text))
    .sort((a, b) => appeal(b.line) - appeal(a.line) || b.at - a.at)
    .slice(0, count)
    .map(({ at }) => at);

// The line for a card, with what you said right before it.
export function momentAt(lines, at) {
  const before = lines[at - 1];
  const line = ({ mine, text }) => ({ mine, text });
  return before?.mine && before.text.length + lines[at].text.length <= 220 && !CODE.test(before.text) ? [line(before), line(lines[at])] : [line(lines[at])];
}
