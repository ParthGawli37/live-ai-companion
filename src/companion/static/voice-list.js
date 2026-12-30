// What the list of everyone's voices says.
import { DEVICE } from "./format.js";

const LANGUAGES = { en: "English", hi: "Hindi", mr: "Marathi", es: "Spanish" };
const capital = (text) => text.replace(/^./, (c) => c.toUpperCase());

// What kind of voice someone has, such as "Young female, British accent, high pitch".
export function kind({ gender, age, language, accent, pitch }) {
  const parts = [[age, gender].filter(Boolean).join(" "), accent && `${accent.split(" ").map(capital).join(" ")} accent`];
  parts.push(LANGUAGES[language] ?? language, pitch && `${pitch} pitch`);
  return capital(parts.filter(Boolean).join(", "));
}

// How far someone's voice is. `others` are the people with the same one.
export function state(person, others = []) {
  if (!person.voice) return `No voice yet, so this ${DEVICE}'s own voice speaks`;
  const why = person.rights && ` (${[person.rights, person.source].filter(Boolean).join(": ")})`;
  const parts = [person.chosen ? `Chosen by you${why || ""}` : "Picked by the app", person.heard ? "has spoken" : "not heard yet"];
  if (person.unavailable) parts.push(`your choice ${person.unavailable} is not available now`);
  if (others.length) parts.push(`same voice as ${others.join(" and ")}`);
  return parts.join(", ");
}

// The others with the same voice.
export const sharing = (person, people) =>
  people.filter((p) => p !== person && p.voice && p.voice.id === person.voice?.id).map((p) => p.name);

// The list as text with tabs, which pastes into a spreadsheet as a table.
export const asTable = (people) =>
  [
    ["Character", "Voice", "Voice ID", "Kind of voice", "Description", "Speaking style", "Speed", "Status"],
    ...people.map((p) => [p.name, p.voice?.title ?? "", p.voice?.id ?? "", kind(p), p.about, p.style, p.speed, state(p, sharing(p, people))]),
  ]
    .map((row) => row.map((cell) => String(cell).replace(/\s+/g, " ")).join("\t"))
    .join("\n");
