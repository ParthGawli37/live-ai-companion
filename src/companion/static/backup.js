// Settings > Backup: everything of yours in one file, and back in from such a file.
import { contents, sortOut, together } from "./backup-file.js";
import { putFiles, savedFiles } from "./files.js";
import { allSaved } from "./library.js";
import { SHORTEST, lock, unlock } from "./locked.js";
import { sure, toast } from "./panels.js";
import { takeHere } from "./sync.js";
import { putSounds, savedSounds } from "./voice.js";
import { makeZip, readZip } from "./zip.js";

const $ = (id) => document.getElementById(id);

const file = (name) => `/api/backup/file?name=${encodeURIComponent(name)}`;
export const VOICES = "personalities/_voices.json";
let missing = 0;
const online = document.documentElement.dataset.online; // its keys never leave the server

// `wanted` picks the files by name, for sharing only some of it over Wi-Fi.
export async function* folderFiles(say = (words) => ($("backup-hint").textContent = words), wanted = () => true) {
  const names = (await fetch("/api/backup").then((answer) => (answer.ok ? answer.json() : Promise.reject(new Error())))).filter(wanted);
  for (const [at, name] of names.entries()) {
    say(`Collecting contacts and pictures, ${at + 1} of ${names.length}...`);
    const answer = await fetch(file(name)).catch(() => null);
    if (answer?.ok) yield [name, await answer.blob()];
    else missing += 1;
  }
}

// The online copy may not reach its database. The chats are on this device, so they go in anyway.
async function* folderOrNone() {
  try {
    yield* folderFiles();
  } catch {
    missing = Infinity;
  }
}

const day = () => {
  const now = new Date();
  return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, "0")}-${`${now.getDate()}`.padStart(2, "0")}`;
};

export async function readKeys() {
  const answer = await fetch("/api/setup-keys/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
  if (!answer?.ok) throw new Error("The keys could not be read, so nothing was made. Try again.");
  return (await answer.json()).keys;
}

// Only the keys, locked, and who has which voice.
async function makeSetup() {
  const [password, again] = [$("setup-password"), $("setup-again")];
  if (password.value.length < SHORTEST) throw new Error(`The password needs at least ${SHORTEST} characters.`);
  if (password.value !== again.value) throw new Error("The two passwords are not the same.");
  const keys = await readKeys();
  if (!Object.keys(keys).length) throw new Error("There are no keys here yet. Put them in under Replies, Voices and Pictures first.");
  const voices = await fetch(file(VOICES)).catch(() => null);
  const empty = { getItem: () => null };
  const folder = voices?.ok ? [[VOICES, await voices.blob()]] : [];
  const zip = await makeZip(contents(empty, { folder, sounds: [], shared: [], keys: await lock(keys, password.value) }));
  password.value = again.value = "";
  return new File([zip], `TalkVerse setup ${day()}.zip`, { type: "application/zip" });
}

async function make() {
  $("backup-hint").textContent = "Collecting your chats...";
  missing = 0;
  await allSaved().catch(() => {});
  const [sounds, shared] = [await savedSounds(), await savedFiles()];
  const zip = await makeZip(contents(localStorage, { folder: folderOrNone(), sounds, shared }));
  const name = `TalkVerse backup ${day()}.zip`;
  localStorage.setItem("backup-made", String(Date.now()));
  drawLast();
  const lost =
    missing === Infinity
      ? " Your own contacts and saved pictures could not be reached, so they are not in it. Your chats are."
      : missing
        ? ` ${missing} pictures could not be reached, so they are not in it.`
        : "";
  $("backup-hint").textContent = `The backup is ready.${lost} Keep it somewhere safe, because it has all your chats in it.`;
  return new File([zip], name, { type: "application/zip" });
}

function save(made) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(made);
  link.download = made.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10 * 60_000);
}

// Resolves to the keys, or to null when the person goes on without them.
function askKeys(locked) {
  const [form, typed] = [$("backup-unlock"), $("backup-open-password")];
  form.hidden = false;
  for (const part of form.querySelectorAll("button, input")) part.disabled = false;
  typed.value = $("backup-unlock-hint").textContent = "";
  typed.focus();
  form.scrollIntoView({ block: "center" });
  return new Promise((resolve) => {
    const end = (keys) => {
      form.hidden = true;
      typed.value = "";
      form.onsubmit = $("backup-without").onclick = null;
      resolve(keys);
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      $("backup-unlock-hint").textContent = "Opening...";
      const keys = await unlock(locked, typed.value);
      if (form.hidden) return;
      if (keys) end(keys);
      else $("backup-unlock-hint").textContent = "That is not the password of this file.";
    };
    $("backup-without").onclick = () => end(null);
  });
}

export async function bringKeys(keys) {
  const answer = await fetch("/api/setup-keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys }) }).catch(() => null);
  if (!answer?.ok) return "The API keys could not be stored, so put those in yourself.";
  const { added, kept, failed } = await answer.json();
  return [
    added.length ? `Keys added: ${added.join(", ")}.` : "",
    kept.length ? `You already had another key here for ${kept.join(", ")}, so that one stays.` : "",
    failed.length ? `Not stored: ${failed.join(", ")}.` : "",
  ].filter(Boolean).join(" ") || "All the keys were here already.";
}

async function bringIn(chosen) {
  const say = (words) => ($("backup-hint").textContent = words);
  say("Reading the backup...");
  const found = await sortOut(await readZip(chosen));
  const chats = [...found.saved.keys()].filter((name) => name.startsWith("chats/")).length;
  const when = found.made ? ` from ${new Date(found.made).toLocaleDateString()}` : "";
  say("");
  const setup = found.keys && !found.saved.size;
  if (setup && online) throw new Error("This is a setup file. Open it in TalkVerse Phone or on a computer.");
  if (!setup && !(await sure("Bring in this backup?", `It has ${chats} ${chats === 1 ? "chat" : "chats"}${when}. They are put together with what is here, and nothing here is deleted.`, "Bring in"))) return;

  const keys = found.keys && !online ? await askKeys(found.keys) : null;

  const lost = await putTogether(found, say);
  const aboutKeys = keys ? await bringKeys(keys) : "API keys were not brought in, so put those in under Replies, Voices and Pictures if they are missing.";
  sessionStorage.setItem("backup-done", `${setup ? "The setup is in." : "The backup is in."} ${lost}${aboutKeys}`);
  location.reload(); // so that new contacts show
}

// Everything but the keys. Says what could not be brought in, if anything.
export async function putTogether(found, say) {
  // Contacts first, because a chat without its contact would not show.
  let lost = 0;
  for (const [at, [name, get]] of found.folder.entries()) {
    say(`Bringing in contacts and pictures, ${at + 1} of ${found.folder.length}...`);
    const answer = await fetch(file(name), { method: "PUT", body: await get() }).catch(() => null);
    if (!answer?.ok) lost += 1;
  }
  say("Bringing in voice messages and files...");
  await putSounds(found.sounds.map(([id, get]) => [id, async () => new Blob([await get()], { type: found.types[id] ?? "audio/webm" })]));
  await putFiles(found.shared);
  say("Bringing in your chats...");
  await takeHere(() => together(localStorage, found.saved));
  return lost ? `${lost} contacts or pictures could not be brought in. ` : "";
}

function drawLast() {
  const last = Number(localStorage.getItem("backup-made"));
  $("backup-last").textContent = last ? `Last backup made here: ${new Date(last).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "No backup was made here yet.";
}

async function busy(act, hint = "backup-hint") {
  const buttons = $("backup").querySelectorAll(".page button, .page input");
  for (const button of buttons) button.disabled = true;
  try {
    await act();
  } catch (error) {
    const full = error.name === "QuotaExceededError";
    $(hint).textContent = full ? "There is not enough room here for these chats. Nothing of yours was changed." : error.message || "That did not work. Try again.";
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

$("setup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  busy(async () => {
    save(await makeSetup());
    $("setup-hint").textContent = "The setup file is saved. Send it to your phone, for example on WhatsApp to yourself or with Google Drive. There, open Settings, Backup, and choose it. The keys in it only open with your password.";
  }, "setup-hint");
});
$("backup").addEventListener("shown", drawLast);
$("backup-save").addEventListener("click", () => busy(async () => save(await make())));
$("backup-share").addEventListener("click", () => busy(async () => navigator.share({ files: [await make()] })));
$("backup-open").addEventListener("change", () => {
  const [chosen] = $("backup-open").files;
  $("backup-open").value = "";
  if (chosen) busy(() => bringIn(chosen));
});
const done = sessionStorage.getItem("backup-done");
if (done) {
  sessionStorage.removeItem("backup-done");
  toast(done);
  $("backup-hint").textContent = done; // the other one fades
}
