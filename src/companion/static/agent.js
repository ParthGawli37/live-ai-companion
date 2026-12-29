// Everyone is an agent of their own. mind.py has the empty template: the same places for everybody, and
// what fills them is different for each. This shows how someone's mind works on their contact page, and
// has the places you left empty worked out for the people you added.
import { bondOf, forgetPlan } from "./bonds.js";
import { ask } from "./people.js";
import { el } from "./format.js";
import { iconButton } from "./panels.js";

let places = {}; // the name of each place in the template, and what it is called
const busy = new Set();
const failed = new Map(); // why it did not work, by person

export const setPlaces = (all) => (places = all ?? {});
const isWhole = (person) => Object.keys(places).every((name) => person.mind?.[name]);

// One request fills all the empty places. `on` has route(), a service, and changed(id), which reads everyone again.
export async function workOut(person, on) {
  if (busy.has(person.id) || !person.own || isWhole(person)) return false;
  busy.add(person.id);
  failed.delete(person.id);
  try {
    await ask("POST", `/${encodeURIComponent(person.id)}/mind`, { route: on.route() });
  } catch (error) {
    failed.set(person.id, error.message);
  }
  busy.delete(person.id);
  await on.changed(person.id);
  return !failed.has(person.id);
}

// People added before there were agents get theirs too, one at a time. It stops at the first that does not
// work, because then the next one will not either, and goes on the next time the app opens.
export async function workOutAll(people, on) {
  for (const person of people) {
    if (person.own && !isWhole(person) && !(await workOut(person, on))) return;
  }
}

export function mindCard(person, on) {
  const card = el("div", "card mind");
  card.append(el("h3", "", `How ${person.name} thinks`));
  const list = el("dl");
  for (const [name, label] of Object.entries(places)) {
    if (!person.mind?.[name]) continue;
    const row = el("div");
    row.append(el("dt", "", label), el("dd", "", person.mind[name]));
    list.append(row);
  }
  if (list.children.length) card.append(list);
  if (busy.has(person.id)) card.append(el("p", "small", "Working out the rest from your description…"));
  else if (person.own && !isWhole(person)) {
    if (failed.has(person.id)) card.append(el("p", "small", `That did not work yet. ${failed.get(person.id)}`));
    const fill = el("button", "plain", list.children.length ? "Work out the rest" : "Work out how they think");
    fill.type = "button";
    fill.addEventListener("click", () => {
      workOut(person, on);
      card.replaceWith(mindCard(person, on));
    });
    card.append(fill);
  }
  const { plan } = bondOf(person.id);
  if (plan) {
    const row = el("div", "remembered");
    const words = el("span");
    words.append(el("strong", "", "Plans next: "), plan.text);
    row.append(
      words,
      iconButton("close", `Drop this plan: ${plan.text}`, () => {
        forgetPlan(person.id);
        row.remove();
      }),
    );
    card.append(row);
  }
  card.append(el("p", "small", `Only ${person.name} has this. No other contact can see it, or what ${person.name} remembers about you.`));
  return card;
}
