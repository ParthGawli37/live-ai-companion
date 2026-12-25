// The collectible cards: a full picture in front, and the moment it was made from on the back.
// Each level has a print of its own, so that ten cards of one person are ten different pictures.
import { titleOf } from "./bonds.js";
import { DEALS } from "./deals.js";
import { TOP, rarity } from "./earn.js";
import { figure, isDrawn } from "./figures.js";
import { el } from "./format.js";
import { scene } from "./scenes.js";

// How the picture of each level is printed. cards.css has the looks.
const PRINTS = ["", "halftone", "duotone", "stripes", "rays", "double", "neon", "night", "galaxy", "prism", "gold"];
const STARS = { Common: 1, Uncommon: 2, Rare: 3, Epic: 4, Legendary: 5 };

const svg = (markup, className) => {
  const holder = document.createElement("template");
  holder.innerHTML = markup; // only fixed drawings from this file
  holder.content.firstChild.setAttribute("class", className);
  return holder.content.firstChild;
};

// One corner, mirrored to all four. Rarer cards get more of an ornament.
const CORNERS = {
  Common: "M8 30V14l6-6h16",
  Uncommon: "M8 44V16l8-8h28M14 34V19l5-5h15",
  Rare: "M8 62V22L22 8h40M14 46V25l11-11h21M8 22h7M22 8v7",
  Epic: "M8 84V26L26 8h58M14 62V29l15-15h33M14 29l-6-3M29 14l-3-6M20 48c0-14 14-28 28-28M20 20l10 10",
  Legendary: "M8 112V30L30 8h82M14 84V33l19-19h51M21 66c0-24 21-45 45-45M21 21l15 15M21 44c8 0 23-15 23-23M8 30h9M30 8v9M14 100l5-6-5-6M100 14l-6 5-6-5",
};
let made = 0;
function frame(grade) {
  const id = `metal-${(made += 1)}`;
  const flips = ["", "translate(0 420) scale(1 -1)", "translate(300 0) scale(-1 1)", "translate(300 420) scale(-1 -1)"];
  // The ornament is on top only. Below, it would run through the words.
  const corners = flips.map((flip, at) => `<path d="${CORNERS[at % 2 ? "Common" : grade]}" transform="${flip}"/>`).join("");
  return svg(
    `<svg viewBox="0 0 300 420" aria-hidden="true"><defs><linearGradient id="${id}" x2="1" y2="1"><stop class="m1"/><stop offset=".3" class="m2"/><stop offset=".5" class="m3"/><stop offset=".72" class="m1"/><stop offset="1" class="m2"/></linearGradient></defs><g fill="none" stroke="url(#${id})" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="3" width="294" height="414" rx="15" stroke-width="6"/><g stroke-width="2.4">${corners}</g></g></svg>`,
    "frame",
  );
}

const star = () => svg('<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1l2.7 6 6.3.7-4.7 4.3 1.3 6.4L10 15.2 4.4 18.4l1.3-6.4L1 7.7 7.3 7z"/></svg>', "star");

// What is on this card: one of the person's photos, a drawing of its own, or their only picture.
function cardArt(person, level) {
  const deal = DEALS[person.id]?.[level - 1];
  if (!deal) return null;
  const shot = person.shots?.[Number(/^photo (\d+)$/.exec(deal)?.[1]) - 1];
  if (shot) return { shot };
  const [pose, place, mirrored] = deal.split(" ");
  return person.drawn && isDrawn(person.id) && pose !== "photo" ? { pose, place, mirrored: Boolean(mirrored) } : null;
}

function drawing(person, level, { pose, place, mirrored }) {
  const holder = document.createElement("template");
  holder.innerHTML = `<svg class="figure" viewBox="0 0 300 312" aria-hidden="true">${figure(person.id, pose, { mirrored, golden: level === TOP })}</svg>`;
  return [scene(place, level + person.id.length * 11), holder.content.firstChild];
}

const day = (at) => new Date(at).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });

function front(person, card, on) {
  const grade = rarity(card.level);
  const side = el("div", "front");
  const art = el("div", "art");
  const own = cardArt(person, card.level);
  if (own?.pose) {
    art.dataset.print = "drawn";
    art.append(...drawing(person, card.level, own));
  } else {
    art.dataset.print = PRINTS[card.level];
    const picture = el("span", "avatar");
    on.draw(picture, own ? { ...person, picture: own.shot.picture } : person);
    art.append(picture, el("i", "ink"), el("i", "light"));
    if (["double", "night"].includes(PRINTS[card.level])) art.append(scene(on.scene(card.level), card.level));
    art.append(el("i", "pattern"));
  }
  art.append(el("i", "fade"));
  const words = el("div", "words");
  const said = card.moment?.findLast((m) => !m.mine)?.text;
  words.append(el("strong", "who", person.name), el("span", "called", card.title));
  if (said) {
    const line = el("p", "said", `“${said}”`);
    line.style.setProperty("--fit", Math.max(0.68, Math.min(1.05, Math.sqrt(62 / said.length))));
    words.append(line);
  }
  const foot = el("footer");
  const stars = el("span", "stars");
  stars.append(...Array.from({ length: STARS[grade] }, star));
  stars.append(el("b", "", grade));
  foot.append(stars, el("small", "", on.describe(person)));
  words.append(foot);
  side.append(art, words, el("i", "foil"), frame(grade), el("span", "gem", String(card.level)));
  return side;
}

// What was said, when, and at which level.
function rear(person, card, on) {
  const side = el("div", "rear");
  const page = el("div", "page");
  page.append(el("strong", "called", card.title));
  const talk = el("div", "talk");
  const length = (card.moment ?? []).reduce((sum, { text }) => sum + text.length + 25, 0);
  talk.style.setProperty("--fit", Math.max(0.62, Math.min(1, Math.sqrt(105 / length))));
  for (const { mine, text } of card.moment ?? []) {
    const line = el("p", mine ? "yours" : "theirs", text);
    line.prepend(el("b", "", mine ? "You" : person.name));
    talk.append(line);
  }
  if (!card.moment?.length) talk.append(el("p", "theirs", `You two reached ${titleOf(person, card.level)}.`));
  page.append(talk, el("p", "date", day(card.at)), el("small", "", `Level ${card.level}, ${titleOf(person, card.level)}. ${on.describe(person)}. Card ${card.level} of ${TOP}.`));
  const credit = cardArt(person, card.level)?.shot?.credit;
  if (credit) page.append(el("small", "", `Photo: ${credit.author}, ${credit.license}`));
  side.append(page, frame(rarity(card.level)));
  return side;
}

// `on` has draw(node, person), describe(person) and scene(level). With `both`, the card has a back.
export function drawCard(person, card, on, both = false) {
  const node = el("article", "tcg");
  node.dataset.rarity = rarity(card.level).toLowerCase();
  node.style.setProperty("--hue", on.hue(person.id));
  const body = el("div", "body3d");
  body.append(front(person, card, on));
  if (both) body.append(rear(person, card, on));
  node.append(body);
  return node;
}

// The side that hides what is on a card that was not opened yet.
export function hiddenSide(level) {
  const side = el("div", "hidden-side");
  side.append(
    svg('<svg viewBox="0 0 300 420" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M150 70L262 210 150 350 38 210z"/><path d="M150 100l88 110-88 110-88-110z"/><path d="M0 0l150 70L300 0M0 420l150-70 150 70M0 0l38 210L0 420M300 0l-38 210 38 210"/></g></svg>', "lines"),
    el("span", "mark", String(level)),
    frame(rarity(level)),
  );
  return side;
}

// Leans the card towards the pointer and moves the light over the foil.
export function lean(node) {
  const set = (x, y) => {
    node.style.setProperty("--x", x.toFixed(3));
    node.style.setProperty("--y", y.toFixed(3));
  };
  node.addEventListener("pointermove", (event) => {
    const box = node.getBoundingClientRect();
    set(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)));
    node.classList.add("held");
  });
  node.addEventListener("pointerleave", () => {
    node.classList.remove("held");
    set(0.5, 0.5);
  });
}
