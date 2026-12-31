// Settings > Share over Wi-Fi: contacts, pictures, voices, keys and chats between TalkVerse on a
// computer and TalkVerse Phone, in both directions.
//
// What travels is a backup file with only the chosen parts, locked (wifi-lock.js). The phone waits
// and the computer comes to it (wifi.py). Whoever sends puts it on the shelf of the other side, whose
// page takes it in by itself while this page is open there.
import { VOICES, bringKeys, folderFiles, putTogether, readKeys } from "./backup.js";
import { contents, sortOut } from "./backup-file.js";
import { savedFiles } from "./files.js";
import { stayAwake } from "./in-app.js";
import { allSaved } from "./library.js";
import { go } from "./panels.js";
import { openStore } from "./store.js";
import { savedSounds } from "./voice.js";
import { PIECE, closePiece, makeCode, openPiece, pairFrom, readCode } from "./wifi-lock.js";
import { makeZip, readZip } from "./zip.js";

const $ = (id) => document.getElementById(id);
const phone = Boolean(document.documentElement.dataset.phone);
const [mine, theirs] = phone ? ["phone", "computer"] : ["computer", "phone"]; // the two shelves
const other = phone ? "computer" : "phone";
const LOOK = 2000;
const WIDE = 8; // every so many looks, everything on the Wi-Fi is asked for the phone, not only its last address

const store = openStore("wifi", ["pair"]);
let pair = null; // { secret, lock, address }
let isNew = false; // made a moment ago, so the computer does not know it yet
let connected = false;
let busy = false;
let sent = ""; // the id of what the other side has yet to take
let failed = ""; // the id of what could not be taken in
let looks = 0; // for the phone without finding it
let round = 0; // goes up when the page is opened, so that an older look stops

const say = (words) => ($("wifi-hint").textContent = words);

async function ask(method, path, body) {
  const plain = body !== undefined && !(body instanceof Blob);
  let answer;
  try {
    answer = await fetch(`/api/wifi${path}`, { method, headers: plain ? { "Content-Type": "application/json" } : {}, body: plain ? JSON.stringify(body) : body });
  } catch {
    throw new Error("TalkVerse is not running. Start it again.");
  }
  if (answer.ok) return answer;
  const said = await answer.json().catch(() => ({}));
  throw Object.assign(new Error(typeof said.detail === "string" ? said.detail : "That did not work. Try again."), { away: answer.status === 503 });
}
const askFor = async (...what) => (await ask(...what)).json();

function draw(state = "") {
  $("wifi-state").textContent = connected ? `Connected to your ${other}.` : state;
  $("wifi-show").hidden = !phone || !isNew || connected;
  $("wifi-pair").hidden = phone || Boolean(pair);
  $("wifi-send").hidden = !connected;
  $("wifi-new").hidden = !pair || isNew;
  $("wifi-again").hidden = !failed;
  $("wifi-send").querySelector("[type=submit]").disabled = busy;
}

const keep = () => store("readwrite", "pair", (list) => list.put(pair, "pair"));

// ---- Finding each other ----

async function openPhone() {
  if (!pair) {
    const { address } = await askFor("GET", "");
    if (!address) throw new Error("This phone is not on Wi-Fi. Connect it, then open this page again.");
    $("wifi-code").textContent = "...";
    const code = makeCode(address);
    pair = { ...(await pairFrom(code)), address: "" };
    isNew = true;
    $("wifi-code").textContent = code;
  }
  await ask("POST", "/open", { secret: pair.secret });
}

async function openComputer(end) {
  draw("Looking for your phone...");
  const { address } = await askFor("POST", "/find", { secret: pair.secret, address: pair.address, wide: Boolean(end) || (looks += 1) % WIDE === 2, ...(end && { end }) });
  looks = 0;
  pair.address = address;
  await keep();
  connected = true;
}

async function look(turn) {
  while (turn === round) {
    if ($("wifi").hidden) {
      stayAwake(false);
      if (phone && !busy) await ask("POST", "/close").catch(() => {});
      connected = false;
      return;
    }
    if (pair && !busy) await once().catch((error) => {
      connected = false;
      draw(error.message);
    });
    await new Promise((done) => setTimeout(done, LOOK));
  }
}

async function once() {
  if (phone) {
    connected = (await askFor("GET", "/near")).connected;
    if (connected && isNew) {
      isNew = false;
      await keep();
    }
    // Android may have moved to another Wi-Fi, and the door follows.
    if (!connected && !isNew) await openPhone();
  } else if (!connected) await openComputer();
  draw(phone && !isNew ? "Waiting for your computer. Open Settings, Share over Wi-Fi in TalkVerse there." : "");
  if (!connected) return;
  const { waiting, taken } = await askFor("GET", "/shelves");
  if (sent && taken[theirs] === sent) {
    sent = "";
    say(`Done. Your ${other} has it.`);
  }
  const parcel = waiting[mine];
  if (parcel && parcel.id !== failed) await work(() => takeIn(parcel), () => (failed = parcel.id));
}

async function work(act, onFail = () => {}) {
  busy = true;
  failed = "";
  draw();
  try {
    await act();
  } catch (error) {
    onFail();
    say(error.name === "QuotaExceededError" ? "There is not enough room here for these chats. Nothing of yours was changed." : error.message || "That did not work. Try again.");
  } finally {
    busy = false;
    draw();
  }
}

// ---- Sending ----

async function send(parts) {
  say("Collecting...");
  if (parts.has("chats")) await allSaved().catch(() => {});
  const wanted = (name) => {
    if (name === VOICES) return parts.has("setup");
    // A chat needs its contact to show.
    return name.startsWith("pictures/") ? parts.has("pictures") : parts.has("contacts") || parts.has("chats");
  };
  const all = parts.has("chats");
  // The keys are inside the lock around everything, so they need no password of their own.
  const keys = parts.has("setup") ? JSON.stringify(await readKeys()) : "";
  const zip = await makeZip(contents(all ? localStorage : { getItem: () => null }, {
    folder: folderFiles(say, wanted),
    sounds: all ? await savedSounds() : [],
    shared: all ? await savedFiles() : [],
    keys,
  }));
  const id = crypto.randomUUID().replaceAll("-", "");
  const pieces = Math.ceil(zip.size / PIECE);
  for (let n = 0; n < pieces; n++) {
    say(`Sending, ${Math.round((n / pieces) * 100)}%...`);
    await ask("PUT", `/shelves/${theirs}/${id}/${n}`, await closePiece(pair.lock, zip.slice(n * PIECE, (n + 1) * PIECE), theirs, id, n, pieces));
  }
  await ask("POST", `/shelves/${theirs}/${id}`, { pieces });
  sent = id;
  say(`Sent. Your ${other} is taking it in. Keep this page open on both.`);
}

// ---- Taking in ----

async function takeIn({ id, pieces }) {
  const parts = [];
  for (let n = 0; n < pieces; n++) {
    say(`Your ${other} is sending something, ${Math.round((n / pieces) * 100)}%...`);
    const piece = await (await ask("GET", `/shelves/${mine}/${id}/${n}`)).blob();
    parts.push(await openPiece(pair.lock, piece, mine, id, n, pieces).catch(() => Promise.reject(new Error("What arrived is damaged. Send it again."))));
  }
  const found = await sortOut(await readZip(new Blob(parts)));
  const lost = await putTogether(found, say);
  const keys = found.keys ? JSON.parse(found.keys) : {};
  const aboutKeys = Object.keys(keys).length ? await bringKeys(keys) : "";
  await ask("DELETE", `/shelves/${mine}/${id}`).catch(() => {});
  sessionStorage.setItem("wifi-done", `Everything from your ${other} is in. ${lost}${aboutKeys}`);
  location.reload(); // so that new contacts show
  await new Promise(() => {}); // nothing else until then
}

// ---- The page ----

$("wifi").addEventListener("shown", async () => {
  const turn = (round += 1);
  stayAwake(true);
  connected = false;
  if (isNew) pair = null; // a fresh code, because the address may be another one now
  draw();
  pair ??= (await store("readonly", "pair", (list) => list.get("pair")).catch(() => null)) ?? null;
  if (turn !== round) return;
  if (phone) await openPhone().catch((error) => draw(error.message));
  draw(phone || !pair ? $("wifi-state").textContent : "Looking for your phone...");
  look(turn);
});

$("wifi-pair").addEventListener("submit", (event) => {
  event.preventDefault();
  const read = readCode($("wifi-typed").value);
  if (!read) return say("That is not the whole code. It has 16 letters and numbers.");
  work(async () => {
    say("Looking for your phone...");
    pair = { ...(await pairFrom(read.code)), address: "" };
    try {
      await openComputer(read.end);
    } catch (error) {
      pair = null;
      throw error;
    }
    $("wifi-typed").value = "";
    say("");
  });
});

$("wifi-send").addEventListener("submit", (event) => {
  event.preventDefault();
  const parts = new Set([...$("wifi-send").querySelectorAll("input:checked")].map((box) => box.value));
  if (!parts.size) return say("Choose what to send first.");
  if (!busy) work(() => send(parts));
});

$("wifi-again").addEventListener("click", () => {
  failed = "";
  say("");
  draw();
});

$("wifi-new").addEventListener("click", async () => {
  pair = null;
  connected = isNew = false;
  sent = failed = "";
  say("");
  await store("readwrite", "pair", (list) => list.delete("pair"));
  if (phone) await openPhone().catch((error) => draw(error.message));
  draw();
});

async function showDone(done) {
  sessionStorage.removeItem("wifi-done");
  // The app shows the chats when it has started, so this waits for that.
  while ($("opening")) await new Promise((next) => setTimeout(next, 100));
  go("settings", { focus: false });
  go("wifi");
  say(done);
}
const done = sessionStorage.getItem("wifi-done");
if (done) showDone(done);
