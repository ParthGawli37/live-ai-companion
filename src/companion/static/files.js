// Pictures, documents, videos and sound files in chats: keeping, reading and making them.
// file-view.js shows them.
//
// Such a message has `file: { id, name, type, size, kind }` added, and its `text` is the caption.
//   kind: "picture", "video", "audio" or "document"
//   width, height: of a picture
//   tiny: the picture in a few letters, to show until it is there
//   seen: what a picture shows, in words, so that every model can talk about it
//   unread: why they could not look at it or read it, and `tries` how often that was
//   about: what someone wanted to send, when they made it. Without an `id` it is not there (yet), and
//   `failed` says why.
// The file itself is kept in the browser's IndexedDB under `id`, and the words of a document next to it.
import { openStore } from "./store.js";

const LONGEST_SIDE = 1600; // of a picture that is sent
// What a service gets to look at. The server makes a larger one this small too (see sharing.py), and
// sending it small is much quicker on a phone.
const ENOUGH_TO_SEE = 130_000;
const TO_SEE = [[1280, 0.82], [1024, 0.76], [896, 0.68]];
const ROOM = 7000; // letters of documents that go along with a message
const LATELY = 12; // messages in which a document still counts as being talked about
let most = 4_000_000; // bytes in a file; the server can say something else
export const setMost = (bytes) => (most = bytes || most);

const store = openStore("files", ["files", "words"]);

// ---- What kind of file it is ----

export const PDF = "application/pdf";
const TYPES = {
  pdf: PDF,
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav",
};
export const endingOf = (name) => name.match(/\.([^.\s]{1,8})$/)?.[1].toLowerCase() ?? "";

export function kindOf(name, type = "") {
  const kind = (TYPES[endingOf(name)] ?? type).split("/")[0];
  return kind === "video" || kind === "audio" ? kind : "document";
}

export function sizeOf(bytes) {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${+(bytes / 1_000_000).toFixed(1)} MB`;
}

const LABELS = { picture: "📷 Photo", video: "🎬 Video", audio: "🎵 Audio" };

// A message with a file in one line, for the chat list and quotes.
export const fileLine = ({ text, file }) => {
  const what = LABELS[file.kind] ?? `📄 ${file.name}`;
  return text ? `${what.split(" ")[0]} ${text}` : what;
};

// ---- What the model reads ----

// What someone wants to send, from a line of their reply, or null. As with voice messages the words can
// be on the next line, so `about` may be empty.
export function takeShared(line) {
  const match = line.match(/^\[(picture|photo|image|file|document)\b\s*:?\s*([^\]]*)\]\s*:?\s*(.*)$/is);
  if (!match) return null;
  const [, word, inside, after] = match.map((part) => part?.trim());
  if (/^(file|document)$/i.test(word)) return { kind: "document", name: inside || "document.pdf", about: after };
  return { kind: "picture", name: "AI picture.jpg", about: [inside, after].filter(Boolean).join(". ") };
}

// A line in parts, so that what is shared stands alone: "here you go [picture] a cat" gives two.
export function splitShared(line) {
  if (line.startsWith("```")) return [line];
  const at = line.search(/\[(?:picture|photo|image|file|document)\b[^\]]*\]/i);
  return at > 0 ? [line.slice(0, at).trim(), line.slice(at)].filter(Boolean) : [line];
}

export function fileForModel({ role, text, file }) {
  const { kind, name, seen, unread, about } = file;
  if (role === "assistant") {
    const mark = kind === "picture" ? "[picture]" : `[file ${name}]`;
    return `${mark} ${about || seen || ""}${file.id ? "" : " (not delivered)"}`.replace("  ", " ").trim();
  }
  const what = kind === "picture" ? "a picture" : `${kind === "document" ? "the document" : `the ${kind} file`} "${name}"`;
  let note = `I sent ${what}`;
  // Without this they make up what it shows. The reason is for you, on the message.
  if (kind === "picture" && !seen) {
    // What was written with it, such as "how do I look?", would only make them pretend.
    return `(${note}, but it did not open for you. You have not seen it and don't know what it shows: say so, never guess)`;
  }
  if (unread) note += `, but you could not open it: ${unread}`;
  else if (kind === "picture") note += `. It shows: ${seen}`;
  else if (kind === "video") note += `. You can only see its name`;
  return `(${note})${text ? ` ${text}` : ""}`;
}

const wordsIn = (text) => text.toLowerCase().match(/\p{N}+|[\p{L}\p{M}]{3,}/gu) ?? [];

// The parts of a long text that fit in `room` and matter most for a question: how it starts, then the
// pieces that share its rarest words. When none do, pieces from all over, as for a summary.
export function passages(text, question, room) {
  if (text.length <= room) return text;
  const pieces = [];
  for (const part of text.split(/\n+/).flatMap((line) => line.match(/.{1,600}(?:\s|$)|.{1,600}/gsu) ?? [])) {
    if (pieces.length && pieces.at(-1).length + part.length < 600) pieces[pieces.length - 1] += `\n${part}`;
    else pieces.push(part);
  }
  const sets = pieces.map((piece) => new Set(wordsIn(piece)));
  const rare = new Map(
    [...new Set(wordsIn(question))].map((word) => {
      const found = sets.filter((set) => set.has(word)).length;
      // Words that are everywhere say nothing about where to look.
      return [word, found && found <= pieces.length / 2 ? Math.log(1 + pieces.length / found) : 0];
    }),
  );
  const score = sets.map((set) => [...rare].reduce((sum, [word, worth]) => sum + (set.has(word) ? worth : 0), 0));
  const chosen = new Set();
  let left = room;
  const take = (i, limit = 0) => {
    const size = pieces[i].length + 5;
    if (chosen.has(i) || size > left - limit) return;
    chosen.add(i);
    left -= size;
  };
  for (let i = 0; i < pieces.length && left > room * 0.75; i++) take(i, room * 0.5);
  const best = pieces.map((_, i) => i).filter((i) => score[i] > 0).sort((a, b) => score[b] - score[a]);
  for (const i of best) take(i);
  const step = Math.max(1, pieces.length / Math.max(1, Math.floor(left / 620)));
  for (let at = step / 2; at < pieces.length; at += step) take(Math.floor(at));
  return [...chosen]
    .sort((a, b) => a - b)
    .map((i, n, all) => (n && all[n - 1] !== i - 1 ? `[…]\n${pieces[i]}` : pieces[i]))
    .join("\n");
}

// The documents being talked about in a chat, newest first, cut to what fits.
export async function documentsIn(log, question, { lately: messages = LATELY, room = ROOM } = {}) {
  const lately = log.slice(-messages).reverse().filter((m) => m.file?.id && ["document", "audio"].includes(m.file.kind));
  const found = [];
  let left = room;
  for (const { file } of lately) {
    if (found.length === 2) break;
    const words = await store("readonly", "words", (list) => list.get(file.id)).catch(() => "");
    if (!words || found.some((one) => one.name === file.name)) continue;
    const text = passages(words, question, found.length ? left : room * 0.75);
    found.push({ name: file.name.slice(0, 200), text });
    left -= text.length;
    if (left < 600) break;
  }
  return found;
}

// ---- Keeping files ----

const online = () => Boolean(globalThis.document?.documentElement.dataset.online);
const UNSENT = "unsent-files";
const unsent = () => JSON.parse(localStorage.getItem(UNSENT) ?? "[]");
const sent = (id) => localStorage.setItem(UNSENT, JSON.stringify(unsent().filter((other) => other !== id)));

async function shareOnline(id, blob) {
  const response = await fetch(`/api/files/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: blob,
    priority: "low",
  });
  // A file the server will never take is not sent again.
  if (response.ok || response.status === 413) sent(id);
}

export async function shareUnsent() {
  for (const id of unsent()) {
    const blob = await store("readonly", "files", (list) => list.get(id));
    if (blob) await shareOnline(id, blob);
    else sent(id);
  }
}
if (online()) {
  shareUnsent().catch(() => {});
  addEventListener("online", () => shareUnsent().catch(() => {}));
  // A new database (see sync.js) gets the files it does not have.
  document.addEventListener("moved", async () => {
    const { shared } = await (await fetch("/api/moved")).json();
    const here = await store("readonly", "files", (list) => list.getAllKeys());
    localStorage.setItem(UNSENT, JSON.stringify([...new Set([...unsent(), ...here.filter((id) => !shared.includes(id))])]));
    await shareUnsent();
  });
}

const urls = new Map(); // id → address of the file in this page
const fresh = new Set(); // just kept, so the message that has it may not be there yet
const keeping = new Map(); // id → what ends when the file is kept

function newId() {
  const id = crypto.randomUUID();
  fresh.add(id);
  setTimeout(() => fresh.delete(id), 60_000);
  return id;
}

async function keep(id, blob, words) {
  await store("readwrite", "files", (list) => list.put(blob, id));
  if (words) await store("readwrite", "words", (list) => list.put(words, id));
  if (online()) {
    localStorage.setItem(UNSENT, JSON.stringify([...unsent(), id]));
    shareOnline(id, blob).catch(() => {}); // tried again when the app opens or the signal is back
  }
}

export async function keepFile(blob, words) {
  const id = newId();
  await keep(id, blob, words);
  return id;
}

// Gives a file its id right away, so that its message can show while the rest is still going on.
// `ready` resolves to { blob }, and until then the file shows from `address`. `kept` fails when
// there was no room.
export function keepSoon(ready, address) {
  const id = newId();
  if (address) urls.set(id, address);
  const kept = ready.then(async ({ blob }) => {
    await keep(id, blob);
    if (!address) return;
    // The smaller one from now on. What is on the screen has the first one already.
    urls.set(id, URL.createObjectURL(blob));
    setTimeout(() => URL.revokeObjectURL(address), 30_000);
  });
  const done = kept.catch(() => {}).then(() => keeping.delete(id));
  keeping.set(id, done);
  return { id, kept };
}

// The file of a message, also when it came from another device. Null when it cannot be had.
export async function fileOf({ id, type, size }) {
  if (!id) return null;
  await keeping.get(id);
  const blob = await store("readonly", "files", (list) => list.get(id));
  if (blob || !online()) return blob ?? null;
  const response = await fetch(`/api/files/${id}`);
  if (!response.ok) return null;
  const found = new Blob([await response.blob()], { type });
  if (found.size !== size) return null;
  await store("readwrite", "files", (list) => list.put(found, id)).catch(() => {});
  return found;
}

// An address for the file that works in this page, or null when the file cannot be had.
export async function addressOf(file) {
  if (!urls.has(file.id)) {
    const blob = await fileOf(file);
    if (!blob) return null;
    if (!urls.has(file.id)) urls.set(file.id, URL.createObjectURL(blob));
  }
  return urls.get(file.id);
}
export const knownAddress = (file) => urls.get(file.id);

// Every file this browser has, as [id, blob].
export async function savedFiles() {
  const ids = await store("readonly", "files", (list) => list.getAllKeys());
  return Promise.all(ids.map(async (id) => [id, await store("readonly", "files", (list) => list.get(id))]));
}

// Files from a backup, as [id, how to get it]. What is here already stays.
export async function putFiles(list) {
  const here = new Set(await store("readonly", "files", (all) => all.getAllKeys()));
  for (const [id, get] of list) {
    if (here.has(id)) continue;
    const blob = await get();
    await store("readwrite", "files", (all) => all.put(blob, id));
    if (online()) localStorage.setItem(UNSENT, JSON.stringify([...unsent(), id]));
  }
}

// Puts one here that another computer has. See github.js.
export const takeFile = (id, blob) => store("readwrite", "files", (list) => list.put(blob, id));

// Deletes the files of messages that are gone. Takes every message that still exists.
export async function forgetFiles(messages) {
  const used = new Set(messages.map((m) => m.file?.id));
  const saved = await store("readonly", "files", (list) => list.getAllKeys());
  const old = saved.filter((id) => !used.has(id) && !fresh.has(id));
  for (const id of old) {
    await store("readwrite", "files", (list) => list.delete(id));
    await store("readwrite", "words", (list) => list.delete(id));
    if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
    urls.delete(id);
  }
  if (online()) await Promise.all(old.map((id) => fetch(`/api/files/${id}`, { method: "DELETE" })));
}

// ---- Getting a file ready to send ----

// Painting a picture again makes it smaller and drops what cameras hide in it, such as the place.
async function painted(blob, longest = LONGEST_SIDE, quality = 0.8) {
  const image = await createImageBitmap(blob);
  const scale = Math.min(1, longest / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const pen = canvas.getContext("2d");
  pen.imageSmoothingQuality = "high";
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, width, height);
  pen.drawImage(image, 0, 0, width, height);
  image.close();
  const smaller = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
  const small = Object.assign(document.createElement("canvas"), { width: 16, height: Math.max(1, Math.round((16 * height) / width)) });
  if (small.height < 200) small.getContext("2d").drawImage(canvas, 0, 0, 16, small.height);
  const tiny = small.toDataURL("image/webp", 0.5);
  return { blob: smaller, width, height, ...(tiny.length < 2000 && { tiny }) };
}

// The picture small enough to be sent quickly, with its words still readable.
async function lighter(blob) {
  let out = blob;
  for (const [side, quality] of TO_SEE) {
    if (out.size <= ENOUGH_TO_SEE) break;
    ({ blob: out } = await painted(blob, side, quality));
  }
  return out;
}

// Some phones do not say what type a file is.
export const isPicture = ({ name = "", type }) =>
  type ? /^image\/(?!svg)/.test(type) : /^(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/.test(endingOf(name));
const asJpeg = (name) => name.replace(/\.[^.]*$/, "") + ".jpg";

// What is known about a picture before it is made smaller, from its size on the screen.
export function pictureFile(name, wide, high) {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(wide, high));
  const [width, height] = [wide, high].map((side) => Math.max(1, Math.round(side * scale)));
  return { name: asJpeg(name), type: "image/jpeg", size: 0, kind: "picture", width, height };
}

// Turns a chosen file into { blob, file }. Throws with a reason to show.
export async function prepare(chosen) {
  const name = chosen.name || "file";
  if (isPicture(chosen)) {
    try {
      const { blob, ...about } = await painted(chosen);
      const file = { name: asJpeg(name), type: blob.type, size: blob.size, kind: "picture", ...about };
      return { blob, file };
    } catch {
      // A picture this browser cannot open still goes as a document.
    }
  }
  if (!chosen.size) throw new Error(`${name} is empty, or it is a folder`);
  if (chosen.size > most) throw new Error(`${name} is too large. Files can be up to ${sizeOf(most)}`);
  // The type decides what opening it does, so it comes from the ending and never from the sender.
  const type = TYPES[endingOf(name)] ?? "application/octet-stream";
  return { blob: new Blob([chosen], { type }), file: { name, type, size: chosen.size, kind: kindOf(name, chosen.type) } };
}

// ---- Looking at files and reading them ----

export async function answerOf(response) {
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  if (response.status === 413) throw new Error("The file is too large.");
  throw new Error(data.reason ?? (typeof data.detail === "string" ? data.detail : "That did not work. Try again."));
}

export async function readWords(file, route, signal) {
  const kept = await store("readonly", "words", (list) => list.get(file.id));
  if (kept !== undefined) return kept;
  const blob = await fileOf(file);
  if (!blob) throw new Error("The file is not on this device.");
  let words;
  if (file.kind === "audio") {
    const response = await fetch("/api/listen", { method: "POST", headers: { "Content-Type": file.type }, body: blob, signal });
    words = (await answerOf(response)).text;
  } else {
    const asked = new URLSearchParams({ name: file.name, ...(route && { route }) });
    const response = await fetch(`/api/read?${asked}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: blob,
      signal,
    });
    words = (await answerOf(response)).words;
  }
  await store("readwrite", "words", (list) => list.put(words, file.id)).catch(() => {});
  return words;
}

// The files to look at before they answer: what came since their last reply, and pictures from shortly
// before that they still have not seen, because it failed or was interrupted. Those get two more tries.
export function toTakeIn(log) {
  const since = log.findLastIndex((m) => m.role === "assistant") + 1;
  return log.filter(({ role, file }, i) => file?.id && (i >= since ||
    (i >= log.length - LATELY * 2 && role === "user" && file.kind === "picture" && !file.seen && (file.tries ?? 0) < 3)));
}

// Has a file you sent looked at or read before they answer. What goes wrong is kept in `unread`, so
// that they can say so. `local` means that nothing may leave this computer.
export async function takeIn(message, { route, local, signal }) {
  const { file, text } = message;
  delete file.unread;
  try {
    if (file.kind === "picture") {
      if (file.seen) return;
      const kept = await fileOf(file);
      if (!kept) throw new Error("The picture is not on this device.");
      const blob = await lighter(kept).catch(() => kept);
      const asked = new URLSearchParams({ note: text.slice(0, 500), ...(route && { route }) });
      const response = await fetch(`/api/see?${asked}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob, signal });
      file.seen = (await answerOf(response)).seen.slice(0, 2500);
      delete file.tries;
    } else if (file.kind === "audio" && local) {
      throw new Error("Only online services can listen to sound.");
    } else if (file.kind !== "video") {
      const words = await readWords(file, route, signal);
      if (!words) throw new Error("There are no words in it.");
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    file.tries = (file.tries ?? 0) + 1;
    file.unread = error instanceof TypeError ? "there was no connection" : error.message;
  }
}

// What someone says about a picture they could not see. No model is asked, because one would make up
// what it shows.
const UNSEEN = [
  "I can't see your picture, it won't open for me. Tap Try again under it?",
  "Your picture isn't opening on my side, so I can't see it yet. Can you tap Try again?",
  "Hmm, I can't open that picture. Try again under it, or tell me what's in it?",
  "The picture didn't come through for me, so I can't say anything about it yet.",
];
export const cannotSee = (roll = Math.random()) => UNSEEN[Math.floor(roll * UNSEEN.length)];

// ---- Making files ----

const unpack = (data, type) => new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type });

// Makes a new picture for a status update. Resolves to a `file`, where `about` is what it shows.
export async function makeStatusPicture(personality, text, route) {
  const made = await answerOf(await post("/api/make/status-picture", { personality, text: text.slice(0, 280), route }));
  const { blob, ...size } = await painted(unpack(made.data, made.type));
  return { id: await keepFile(blob), name: "AI picture.jpg", type: blob.type, size: blob.size, kind: "picture", ...size, about: made.shows.slice(0, 600) };
}

const post = (path, body) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Makes what someone wants to send. Resolves to the `file` of the message, with its id.
export async function makeFile({ kind, name, about }, { personality, route, messages, files }) {
  if (kind === "picture") {
    const response = await post("/api/make/picture", { about: about.slice(0, 1500), personality, route });
    if (!response.ok) await answerOf(response);
    const { blob, ...size } = await painted(await response.blob());
    return { id: await keepFile(blob), name, type: blob.type, size: blob.size, kind, ...size, about, seen: about };
  }
  const made = await answerOf(
    await post("/api/make/document", { name: name.slice(0, 200), about: about.slice(0, 1500), personality, route, messages, files }),
  );
  const type = TYPES[endingOf(made.name)] ?? "application/octet-stream";
  const blob = unpack(made.data, type);
  const id = await keepFile(blob, made.words);
  return { id, name: made.name, type, size: blob.size, kind: "document", about };
}
