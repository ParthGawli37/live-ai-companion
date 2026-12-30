// What is in a backup file. backup.js makes and reads them.
//
// The layout is the same as that of the GitHub sync:
//   about.json              { app, format, made }
//   saved/<name>.json       each part of what the browser keeps, as in sync.js
//   folder/...              contacts and saved pictures, from the app's own folder
//   sounds/<id>, sounds.json   voice messages, and the type of each
//   shared/<id>             pictures and documents from chats
//   keys.locked             only in a setup file: the API keys, locked with a password (locked.js)
import { isKept, join, parts } from "./sync.js";

const FORMAT = 1;
const ID = /^[0-9a-f-]{36}$/;

const text = (words) => new Blob([words]);

// "chats/holmes" → "chats/holmes", with anything odd in a name written so that every computer takes it.
const nameOut = (name) => name.split("/").map((part) => encodeURIComponent(part).replaceAll("*", "%2A")).join("/");
const nameIn = (name) => name.split("/").map(decodeURIComponent).join("/");

export async function* contents(store, { folder, sounds, shared, keys = "", now = Date.now() }) {
  yield ["about.json", text(JSON.stringify({ app: "TalkVerse", format: FORMAT, made: now }))];
  for (const [name, value] of parts(store)) yield [`saved/${nameOut(name)}.json`, text(value)];
  if (keys) yield ["keys.locked", text(keys)];
  yield ["sounds.json", text(JSON.stringify(Object.fromEntries(sounds.map(([id, blob]) => [id, blob.type]))))];
  for (const [id, blob] of sounds) yield [`sounds/${id}`, blob];
  for (const [id, blob] of shared) yield [`shared/${id}`, blob];
  for await (const [name, blob] of folder) yield [`folder/${name}`, blob];
}

// What is in the file, sorted by kind. A ZIP from GitHub has everything in one more folder.
export async function sortOut(files) {
  const about = [...files.keys()].filter((name) => /^([^/]+\/)?about\.json$/.test(name)).sort((a, b) => a.length - b.length)[0];
  const said = about && (await files.get(about)().then((blob) => blob.text()).then(JSON.parse).catch(() => null));
  if (said?.app !== "TalkVerse") throw new Error("This is not a TalkVerse backup.");
  if (!(said.format <= FORMAT)) throw new Error("This backup is from a newer TalkVerse. Update this one first.");
  const top = about.slice(0, -"about.json".length);
  const found = { made: said.made, saved: new Map(), folder: [], sounds: [], shared: [], types: {}, keys: "" };
  for (const [whole, get] of files) {
    if (!whole.startsWith(top)) continue;
    const name = whole.slice(top.length);
    const [kind] = name.split("/");
    const rest = name.slice(kind.length + 1);
    if (name === "sounds.json") found.types = JSON.parse(await (await get()).text());
    else if (name === "keys.locked") found.keys = await (await get()).text();
    else if (kind === "saved" && rest.endsWith(".json")) {
      const own = nameIn(rest.slice(0, -5));
      if (isKept(own)) found.saved.set(own, await (await get()).text());
    } else if (kind === "folder" && rest) found.folder.push([rest, get]);
    else if ((kind === "sounds" || kind === "shared") && ID.test(rest)) found[kind].push([rest, get]);
  }
  found.folder.sort(([a], [b]) => a.endsWith("/library.json") - b.endsWith("/library.json"));
  return found;
}

// What has to change here so that both are together. Nothing here is lost.
export function together(store, saved) {
  const here = parts(store);
  const values = new Map();
  for (const [name, value] of saved) {
    const next = join(name, here.get(name) ?? null, value);
    if (next !== null && next !== (here.get(name) ?? null)) values.set(name, next);
  }
  return values;
}
