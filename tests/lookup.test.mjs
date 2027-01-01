import assert from "node:assert/strict";
import { test } from "node:test";
import { ageOf, photosOf, readAbout, sourceOf, whoIs, worthReading } from "../src/companion/static/lookup.js";

const value = (v) => ({ rank: "normal", mainsnak: { datavalue: { value: v } } });
const item = (title, index, label, description) => ({ title, index, terms: { label: [label], description: [description] } });
const ENTITIES = {
  Q1: { claims: { P1441: [value({ id: "Q9" })] }, sitelinks: { enwiki: { title: "Nami (One Piece)" } } },
  Q2: { claims: { P1441: [value({ id: "Q8" })] }, sitelinks: {} },
  Q3: { claims: { P569: [value({ time: "+1976-10-21T00:00:00Z" })], P21: [value({ id: "Q6581072" })], P18: [value("Nami T.jpg")] }, sitelinks: { enwiki: { title: "Nami Tamaki" }, enwikiquote: { title: "Nami Tamaki" } } },
  Q4: { claims: { P569: [value({ time: "+2015-01-01T00:00:00Z" })] } },
  Q8: { labels: { en: { value: "League of Legends" } } },
  Q9: { labels: { en: { value: "One Piece" } } },
};
const photo = (title, about = {}) => ({
  title: `File:${title}`,
  imageinfo: [{
    mime: "image/jpeg", width: 2000, height: 3000, url: `https://upload.test/${title}`, descriptionurl: `https://commons.test/${title}`,
    thumburl: `https://upload.test/thumb/${title}/330px-${title}`,
    extmetadata: { LicenseShortName: { value: "CC BY 4.0" }, Artist: { value: '<a href="x">Ann &amp; Bo</a>' }, DateTimeOriginal: { value: "2019-05-01" }, ...about },
  }],
});
let asked = [];
let photos = [];
let down = false;
globalThis.fetch = async (address) => {
  const url = new URL(address);
  const q = Object.fromEntries(url.searchParams);
  asked.push([url.hostname.split(".")[1] === "wikidata" ? "data" : url.hostname.split(".")[0], q]);
  if (down) return { ok: false, status: 429 };
  const give = (body) => ({ ok: true, json: async () => body });
  const pages = (list) => give({ query: { pages: list } });
  if (q.action === "wbgetentities") return give({ entities: Object.fromEntries(q.ids.split("|").map((id) => [id, ENTITIES[id]])) });
  if (q.prop === "imageinfo") return pages(photos);
  if (q.prop === "extracts") return pages([{ title: q.titles, extract: url.hostname.includes("quote") ? "== Quotes ==\nI like maps." : "Start.\n== Personality ==\nGreedy.\n" }]);
  if (q.prop === "pageimages") return pages([{ title: "Nami (One Piece)", thumbnail: { source: "https://upload.test/nami.jpg" } }]);
  if (q.gsrsearch.includes("P31=Q5")) return pages([item("Q4", 2, "Nami Young", "actress (born 2015)"), item("Q3", 1, "Nami Tamaki", "Japanese singer")]);
  if (q.gsrsearch.includes("P1441")) return pages([item("Q2", 1, "Nami", "character"), item("Q1", 2, "Nami", "fictional character from One Piece"), item("Q7", 3, "Nami Village", "location in a game")]);
  return pages([
    { title: "Nami", index: 1, description: "Topics referred to by the same term", pageprops: { wikibase_item: "Q5", disambiguation: "" } },
    { title: "Nami Island", index: 2, description: "Island in Korea", pageprops: { wikibase_item: "Q6" } },
    { title: "Nami (One Piece)", index: 3, description: "Fictional character from One Piece", pageprops: { wikibase_item: "Q1" } },
  ]);
};

test("a name of several people and characters gives all of them, each with what tells them apart", async () => {
  const all = await whoIs("Nami");
  assert.deepEqual(all.map(({ id }) => id).sort(), ["Q1", "Q2", "Q3", "Q4"]);
  assert.equal(all[0].id, "Q1"); // the exact name, with a page
  assert.deepEqual([all[0].kind, sourceOf(all[0]), all[0].picture], ["character", "One Piece", "https://upload.test/nami.jpg"]);
  assert.equal(all.find(({ id }) => id === "Q3").kind, "person");
});

test("the film or show puts the right one first", async () => {
  assert.equal((await whoIs("Nami", "League of Legends"))[0].id, "Q2");
});

test("signs with a meaning in a search are left out", async () => {
  asked = [];
  await whoIs('-Nami "x" insource:/a/');
  assert.ok(asked[0][1].gsrsearch.startsWith("Nami x insource a"));
});

test("no connection is said, and not shown as nobody", async () => {
  down = true;
  await assert.rejects(whoIs("Nami"), /busy/);
  down = false;
});

test("where a character is from, without a list of works", () => {
  assert.equal(sourceOf({ about: "fictional character from the Harry Potter series", works: [] }), "Harry Potter series");
  assert.equal(sourceOf({ works: [], article: "Penny (The Big Bang Theory)" }), "The Big Bang Theory");
  assert.equal(sourceOf({ works: ["Avengers", "Iron Man"] }, "iron man"), "Iron Man");
});

test("what is read about someone real has their talk, and nothing for a child", async () => {
  const one = await readAbout({ id: "Q3", kind: "person", name: "Nami Tamaki", article: "Nami Tamaki", quotes: "Nami Tamaki" });
  assert.deepEqual([one.sex, one.photo, one.born], ["female", "Nami T.jpg", "+1976-10-21T00:00:00Z"]);
  assert.equal(one.notes[1].text, "I like maps.");
  await assert.rejects(readAbout({ id: "Q4", kind: "person", name: "Nami Young" }), /under 18/);
});

test("private parts of an article are not read", () => {
  const text = "Who.\n== Personal life ==\nSecret.\n=== Style ===\nAlso secret.\n== Career ==\nWork.\n== Public image ==\nFunny.\n=== Voice ===\nLow.";
  const read = worthReading(text);
  assert.ok(!/secret/i.test(read));
  assert.ok(read.startsWith("Who.") && read.includes("Voice: Low.") && read.includes("Career: Work."));
  assert.ok(worthReading(`Who. ${"a".repeat(9000)}\n== Voice ==\n${"b".repeat(9000)}`, 5000).length <= 5000);
});

test("ages, with only a year too", () => {
  const today = new Date(2027, 0, 1);
  assert.equal(ageOf("+2009-01-01T00:00:00Z", today), 18);
  assert.equal(ageOf("+2009-00-00T00:00:00Z", today), 17);
  assert.equal(ageOf(undefined, today), null);
});

test("photos are free, of an adult, and say who made them", async () => {
  photos = [
    photo("Nami_a.jpg"), photo("Nami_cosplay.jpg"), photo("Nami_child.jpg", { DateTimeOriginal: { value: "1990" } }),
    photo("Nami_b.jpg", { LicenseShortName: undefined }), photo("Nami_cropped.jpg"),
  ];
  const someone = { kind: "person", name: "Nami", born: "+1976-10-21T00:00:00Z" };
  const found = await photosOf(someone);
  assert.deepEqual(found.map(({ credit }) => credit.title), ["Nami cropped", "Nami a"]);
  assert.equal(found[0].large, "https://upload.test/thumb/Nami_cropped.jpg/960px-Nami_cropped.jpg");
  assert.equal(found[0].credit.author, "Ann & Bo");
  photos = [photo("Nami_c.jpg", { DateTimeOriginal: undefined })];
  assert.equal((await photosOf({ ...someone, born: "+2005-01-01T00:00:00Z" })).length, 0); // may be from before
});
