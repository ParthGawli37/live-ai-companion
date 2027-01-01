// Finds out who someone is, for filling in a new contact: who has that name, real or made up, what is
// known about them, and photos of them that may be used. This asks Wikipedia, Wikidata, Wikiquote and
// Wikimedia Commons straight from here, because they turn away the servers the online copy runs on.
// Only the name and the film or show go there, never anything from a chat.
const WIKI = "https://en.wikipedia.org/w/api.php";
const DATA = "https://www.wikidata.org/w/api.php";
const QUOTE = "https://en.wikiquote.org/w/api.php";
const COMMONS = "https://commons.wikimedia.org/w/api.php";

const MOST = 12; // in the list to choose from
const TEXT = 6500; // letters to read about someone
const SAID = 2000; // letters of things they said
const ADULT = 18;

async function get(site, about) {
  const query = new URLSearchParams({ action: "query", format: "json", formatversion: 2, origin: "*", ...about });
  const response = await fetch(`${site}?${query}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(response.status === 429 ? "busy" : "down");
  return response.json();
}

// Without what has a meaning of its own in a search.
const words = (text) => text.replace(/[^\p{L}\p{M}\p{N}.'’ -]/gu, " ").replace(/(^|\s)[-.]+/g, " ").replace(/\s+/g, " ").trim();
const plain = (text = "") => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const hasAll = (text, asked) => plain(asked).split(" ").every((word) => ` ${plain(text)} `.includes(` ${word} `));
const pagesOf = (answer) => [...(answer.query?.pages ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

const MADE_UP = /\b(character|superhero|supervillain|superheroine|protagonist|antagonist|fictional|fictitious)\b/i;
const REAL = /\(born |\b(born|died) (in )?\d{4}|\(\d{4}\s*[–-]|\b(actor|actress|singer|rapper|musician|politician|scientist|author|writer|comedian|model|player|footballer|cricketer|businessman|businesswoman|entrepreneur|director|youtuber|journalist|physicist|engineer)\b/i;
const NOT_SOMEONE = /\b(disambiguation|given name|surname|family name|list of|song|album|episode|film by|video game|village|city|island|river|planet|weapon|ship|location)\b/i;

function kindOf(about) {
  if (MADE_UP.test(about)) return "character";
  if (NOT_SOMEONE.test(about)) return null;
  return REAL.test(about) ? "person" : null;
}

// ---- Who has this name ----

// A list of { id, kind, name, about, works, article, quotes, picture }, the likeliest first. `id` is the
// one in Wikidata. `work` is the film or show, or anything else that tells them apart.
export async function whoIs(name, work = "") {
  const [asked, from] = [words(name), words(work)];
  if (!asked) return [];
  const terms = { generator: "search", gsrnamespace: 0, prop: "pageterms", wbptterms: "label|description", wbptlanguage: "en", uselang: "en" };
  const about = { generator: "search", prop: "description|pageprops", ppprop: "wikibase_item|disambiguation" };
  const searches = await Promise.allSettled([
    get(WIKI, { ...about, gsrsearch: `${asked} ${from}`.trim(), gsrlimit: 10 }),
    get(DATA, { ...terms, gsrsearch: `${asked} haswbstatement:P31=Q5`, gsrlimit: 12 }), // P31=Q5: is a human
    get(DATA, { ...terms, gsrsearch: `${asked} haswbstatement:P1441`, gsrlimit: 12 }), // P1441: present in a work
  ]);
  if (searches.every(({ status }) => status === "rejected")) {
    const busy = searches.some(({ reason }) => reason.message === "busy");
    throw new Error(busy ? "Wikipedia is busy. Try again in a minute." : "Wikipedia could not be reached. Check your internet.");
  }
  const [articles, people, characters] = searches.map(({ value }) => (value ? pagesOf(value) : []));

  const found = new Map();
  const add = (id, kind, label, text, rank) => {
    if (!id || !kind || !label || found.has(id)) return;
    found.set(id, { id, kind, name: label.replace(/\s*\([^)]*\)$/, ""), about: text, works: [], rank });
  };
  for (const [kind, pages] of [["person", people], ["character", characters]]) {
    for (const [rank, { title, terms: said }] of pages.entries()) {
      const text = said?.description?.[0] ?? "";
      if (kind === "character" && !MADE_UP.test(text) && NOT_SOMEONE.test(text)) continue;
      add(title, kind, said?.label?.[0], text, rank);
    }
  }
  for (const [rank, { title, description = "", pageprops = {} }] of articles.entries()) {
    if ("disambiguation" in pageprops || /^List of/.test(title)) continue;
    add(pageprops.wikibase_item, kindOf(`${title} ${description}`), title, description, rank);
  }

  const all = [...found.values()];
  await addWorks(all).catch(() => {});
  const score = (one) => {
    const fits = from && (hasAll([one.about, one.article, ...one.works].join(" "), from) ? 8 : 0);
    const exact = plain(one.name) === plain(asked) ? 4 : hasAll(one.name, asked) ? 2 : 0;
    return fits + exact + (one.article ? 2 : 0) - one.rank * 0.1;
  };
  const best = all.sort((a, b) => score(b) - score(a)).slice(0, MOST);
  await addFaces(best).catch(() => {}); // without them it is still a list
  return best;
}

const valuesOf = (entity, property) =>
  (entity?.claims?.[property] ?? [])
    .filter(({ rank }) => rank !== "deprecated")
    .sort((a, b) => (b.rank === "preferred") - (a.rank === "preferred"))
    .map(({ mainsnak }) => mainsnak?.datavalue?.value)
    .filter(Boolean);

// The pages about them, and for characters what they are in.
async function addWorks(all) {
  const pick = { action: "wbgetentities", sitefilter: "enwiki|enwikiquote" };
  const idsOf = (ones) => ones.map(({ id }) => id).slice(0, 50).join("|");
  const [made, real] = [all.filter(({ kind }) => kind === "character"), all.filter(({ kind }) => kind === "person")];
  const [one, two] = await Promise.all([
    made.length ? get(DATA, { ...pick, ids: idsOf(made), props: "sitelinks|claims" }) : {},
    real.length ? get(DATA, { ...pick, ids: idsOf(real), props: "sitelinks" }) : {}, // theirs can be very long
  ]);
  const entities = { ...one.entities, ...two.entities };
  const works = new Map();
  for (const someone of all) {
    const entity = entities[someone.id];
    someone.article = entity?.sitelinks?.enwiki?.title;
    someone.quotes = entity?.sitelinks?.enwikiquote?.title;
    if (someone.kind === "character") works.set(someone, valuesOf(entity, "P1441").slice(0, 3).map(({ id }) => id));
  }
  const ids = [...new Set([...works.values()].flat())].slice(0, 50);
  if (!ids.length) return;
  const named = await get(DATA, { action: "wbgetentities", ids: ids.join("|"), props: "labels", languages: "en" });
  for (const [someone, list] of works) {
    someone.works = [...new Set(list.map((id) => named.entities?.[id]?.labels?.en?.value).filter(Boolean))];
  }
}

// Only pictures that are free to use, as everywhere here.
async function addFaces(all) {
  const titles = all.map(({ article }) => article).filter(Boolean);
  if (!titles.length) return;
  const answer = await get(WIKI, {
    prop: "pageimages", titles: titles.join("|"), piprop: "thumbnail", pithumbsize: 250, pilimit: 50, pilicense: "free",
  });
  const faces = new Map(pagesOf(answer).map(({ title, thumbnail }) => [title, thumbnail?.source]));
  for (const someone of all) someone.picture = faces.get(someone.article);
}

// The film, show or book of a character: the one that was asked for, if it is among them.
export function sourceOf({ about = "", works = [], article = "" }, work = "") {
  const fits = work && works.find((title) => hasAll(title, work));
  const named = article.match(/\(([^)]+)\)$/)?.[1].replace(/\bcharacter\b/i, "").trim();
  const told = about.match(/\b(?:character|protagonist|antagonist|superhero\w*|supervillain)\b.*?\b(?:from|in|of)\s+(?:the\s+)?(.+)$/i)?.[1];
  return fits || works[0] || named || told || work || "";
}

// ---- What is known about the one that was chosen ----

const WORTH = /personality|character|portrayal|voice|manner|public image|image|style|artistry|philosophy|views on|approach|method|humou?r|appearances?|development|concept|creation|reception|career|comedy|speak/i;
const NEVER = /references|see also|external links|notes|bibliography|filmography|discography|awards|further reading|personal life|health|relationship|religio|politic|death|controvers|legal|lawsuit|family|early life|sources/i;

// The start of an article and then the parts that say how someone is, for as long as there is room.
export function worthReading(text, room = TEXT) {
  const parts = text.split(/^(==+ .+? ==+)$/m);
  const chosen = [parts[0].trim().slice(0, room / 2)];
  let skipping = 0; // the level of a part that is left out, with everything under it
  const rest = [];
  for (let i = 1; i < parts.length; i += 2) {
    const level = parts[i].match(/^=+/)[0].length;
    const title = parts[i].replaceAll("=", "").trim();
    if (skipping && level > skipping) continue;
    skipping = NEVER.test(title) ? level : 0;
    const body = parts[i + 1].trim();
    if (!skipping && body && WORTH.test(title)) rest.push({ title, body, first: /personality|character|portrayal|voice|manner|style|humou?r/i.test(title) });
  }
  rest.sort((a, b) => b.first - a.first);
  let left = room - chosen[0].length;
  for (const { title, body } of rest) {
    if (left < 200) break;
    const part = `${title}: ${body}`.slice(0, Math.min(left, 2200));
    chosen.push(part);
    left -= part.length + 2;
  }
  return chosen.filter(Boolean).join("\n\n");
}

const articleText = async (site, title) =>
  pagesOf(await get(site, { prop: "extracts", explaintext: 1, titles: title, redirects: 1 }))[0]?.extract ?? "";

// How old someone is for certain. A birthday that is only known by its year counts as the last day.
export function ageOf(born, today = new Date()) {
  const [, year, month, day] = born?.match(/^\+?(\d{4})-(\d\d)-(\d\d)/) ?? [];
  if (!year) return null;
  const birthday = [Number(month) || 12, Number(day) || 31];
  const now = [today.getMonth() + 1, today.getDate()];
  const had = now[0] > birthday[0] || (now[0] === birthday[0] && now[1] >= birthday[1]);
  return today.getFullYear() - year - (had ? 0 : 1);
}

// Adds to someone from the list what there is to read about them: `notes`, and for someone real `sex`,
// `born` and where their photos are.
export async function readAbout(someone) {
  const [entity, article, quotes] = await Promise.allSettled([
    get(DATA, { action: "wbgetentities", ids: someone.id, props: "claims" }),
    someone.article ? articleText(WIKI, someone.article) : "",
    someone.quotes ? articleText(QUOTE, someone.quotes) : "",
  ]);
  const facts = entity.value?.entities?.[someone.id];
  const first = (property) => valuesOf(facts, property)[0];
  const born = first("P569")?.time ?? someone.about?.match(/\bborn (?:in )?(?:\w+ )*?(\d{4})/)?.[1]?.concat("-00-00");
  if (someone.kind === "person") {
    if (!facts) throw new Error("Wikidata could not be reached. Try again in a minute."); // it has the birthday
    const age = ageOf(born);
    if (age !== null && age < ADULT) throw new Error(`${someone.name} is under 18, so this can't be filled in from the internet.`);
  }
  const notes = [];
  if (article.value) notes.push({ title: `Wikipedia, ${someone.article}`, text: worthReading(article.value), url: pageOf("en.wikipedia.org", someone.article) });
  if (quotes.value) {
    const said = quotes.value.replace(/^=+ .+ =+$/gm, "").replace(/\n{2,}/g, "\n").trim().slice(0, SAID);
    notes.push({ title: "Wikiquote, only to hear how they put things", text: said, url: pageOf("en.wikiquote.org", someone.quotes) });
  }
  return {
    ...someone,
    notes,
    born,
    sex: { Q6581097: "male", Q2449503: "male", Q6581072: "female", Q1052281: "female" }[first("P21")?.id] ?? "",
    photo: first("P18"),
    category: first("P373"),
  };
}

const pageOf = (site, title) => `https://${site}/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`;

// ---- Photos ----

const NO_FACE = /cosplay|logo|signature|autograph|\bwax\b|tussaud|statue|sculpture|poster|grave|tomb|walk of fame|plaque|\bmap\b|screenshot|crowd|audience|building|banner|ticket|handprint|mural|graffiti|\bbook\b/i;
const PAPERS = { LicenseShortName: 1, LicenseUrl: 1, Artist: 1, DateTimeOriginal: 1 };
const textOf = (html = "") => html.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&(nbsp|#160);/g, " ").replace(/\s+/g, " ").trim();

// Photos of someone that are free to use: a list of { small, large, credit }. Photos of someone real as a
// child are left out, and so are undated ones of someone who was a child not long ago.
export async function photosOf(someone, most = 18) {
  const from = someone.kind === "character" ? ` "${words(sourceOf(someone))}"` : "";
  const info = {
    prop: "imageinfo", iiprop: "url|size|mime|extmetadata", iiurlwidth: 330, iiextmetadatafilter: Object.keys(PAPERS).join("|"),
  };
  const searches = await Promise.allSettled([
    someone.photo ? get(COMMONS, { ...info, titles: `File:${someone.photo}` }) : {},
    someone.category ? get(COMMONS, { ...info, generator: "categorymembers", gcmtitle: `Category:${someone.category}`, gcmtype: "file", gcmlimit: 50 }) : {},
    get(COMMONS, { ...info, generator: "search", gsrnamespace: 6, gsrlimit: 40, gsrsearch: `filetype:bitmap intitle:"${words(someone.name)}"${from}` }),
  ]);
  if (searches.every(({ status }) => status === "rejected")) throw new Error("Photos could not be looked up. Check your internet.");
  const files = new Map();
  for (const [where, { value }] of searches.entries()) {
    for (const page of value ? pagesOf(value) : []) {
      const photo = usable(page, someone);
      if (photo && !files.has(page.title)) files.set(page.title, { ...photo, order: where * 10 - photo.score + files.size * 0.05 });
    }
  }
  return [...files.values()].sort((a, b) => a.order - b.order).slice(0, most).map(({ small, large, credit }) => ({ small, large, credit }));
}

function usable({ title, imageinfo }, someone) {
  const [file] = imageinfo ?? [];
  if (!file?.thumburl || !/^image\/(jpeg|png|webp)$/.test(file.mime) || Math.min(file.width, file.height) < 250) return null;
  const name = title.replace(/^File:/, "").replace(/\.\w+$/, "").replaceAll("_", " ");
  if (NO_FACE.test(name)) return null;
  const papers = Object.fromEntries(Object.keys(PAPERS).map((key) => [key, textOf(file.extmetadata?.[key]?.value)]));
  if (!papers.LicenseShortName) return null;
  if (someone.kind === "person") {
    const age = ageOf(someone.born);
    const taken = Number(papers.DateTimeOriginal.match(/\b(1[89]|20)\d\d\b/)?.[0]);
    const year = Number(someone.born?.match(/\d{4}/)?.[0]);
    if (year && taken && taken - year <= ADULT) return null;
    if (age !== null && age < 30 && !taken) return null;
  }
  // The same picture, larger, in a size that is always there.
  const large = file.width > 960 ? file.thumburl.replace(/\/\d+px-/, "/960px-") : file.url;
  return {
    small: file.thumburl,
    large,
    // One person fills an upright picture, and a cut one is mostly the face.
    score: (file.height >= file.width ? 4 : 0) + (/crop/i.test(name) ? 4 : 0) - (/\b(and|with|&)\b/i.test(name) ? 4 : 0),
    credit: {
      title: name.slice(0, 200),
      author: papers.Artist.slice(0, 200) || "unknown",
      license: papers.LicenseShortName.slice(0, 100),
      license_link: papers.LicenseUrl.replace(/^http:/, "https:").match(/^https:\/\/\S{1,500}$/)?.[0] ?? "",
      link: file.descriptionurl?.match(/^https:\/\/\S{1,590}$/)?.[0] ?? "",
    },
  };
}

// A photo from there as a file to cut and keep.
export async function photoFile({ large, small }) {
  for (const address of [large, small]) {
    const response = await fetch(address, { signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (response?.ok) return response.blob();
  }
  throw new Error("That photo could not be loaded. Try another one.");
}

// The same for a contact that is there already, or for one typed by hand: `who` has a name, a kind and
// for a character the film or show.
export async function findThem(who) {
  if (who.id) return who;
  const all = (await whoIs(who.name, who.source)).filter(({ kind }) => kind === who.kind);
  const exact = all.find((one) => plain(one.name) === plain(who.name)) ?? all.find((one) => hasAll(one.name, who.name));
  if (!exact) throw new Error(`Nothing was found about ${who.name}.`);
  return readAbout(exact);
}
