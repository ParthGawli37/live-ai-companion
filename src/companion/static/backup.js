// Settings > Backup: everything of yours in one file, and back in from such a file.
import { contents, sortOut, together } from "./backup-file.js";
import { putFiles, savedFiles } from "./files.js";
import { allSaved } from "./library.js";
import { sure, toast } from "./panels.js";
import { takeHere } from "./sync.js";
import { putSounds, savedSounds } from "./voice.js";
import { makeZip, readZip } from "./zip.js";

const $ = (id) => document.getElementById(id);

const file = (name) => `/api/backup/file?name=${encodeURIComponent(name)}`;
let missing = 0;

async function* folderFiles() {
  const names = await fetch("/api/backup").then((answer) => (answer.ok ? answer.json() : Promise.reject(new Error())));
  for (const [at, name] of names.entries()) {
    $("backup-hint").textContent = `Collecting contacts and pictures, ${at + 1} of ${names.length}...`;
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

async function make() {
  $("backup-hint").textContent = "Collecting your chats...";
  missing = 0;
  await allSaved().catch(() => {});
  const [sounds, shared] = [await savedSounds(), await savedFiles()];
  const zip = await makeZip(contents(localStorage, { folder: folderOrNone(), sounds, shared }));
  const day = new Date();
  const name = `TalkVerse backup ${day.getFullYear()}-${`${day.getMonth() + 1}`.padStart(2, "0")}-${`${day.getDate()}`.padStart(2, "0")}.zip`;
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

async function bringIn(chosen) {
  const say = (words) => ($("backup-hint").textContent = words);
  say("Reading the backup...");
  const found = await sortOut(await readZip(chosen));
  const chats = [...found.saved.keys()].filter((name) => name.startsWith("chats/")).length;
  const when = found.made ? ` from ${new Date(found.made).toLocaleDateString()}` : "";
  say("");
  if (!(await sure("Bring in this backup?", `It has ${chats} ${chats === 1 ? "chat" : "chats"}${when}. They are put together with what is here, and nothing here is deleted.`, "Bring in"))) return;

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
  sessionStorage.setItem("backup-done", lost ? `The backup is in. ${lost} contacts or pictures could not be brought in.` : "The backup is in. API keys are not part of it, so put those in under Replies, Voices and Pictures.");
  location.reload(); // so that new contacts show
}

function drawLast() {
  const last = Number(localStorage.getItem("backup-made"));
  $("backup-last").textContent = last ? `Last backup made here: ${new Date(last).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "No backup was made here yet.";
}

async function busy(act) {
  const buttons = $("backup").querySelectorAll(".page button, .page input");
  for (const button of buttons) button.disabled = true;
  try {
    await act();
  } catch (error) {
    const full = error.name === "QuotaExceededError";
    $("backup-hint").textContent = full ? "There is not enough room here for these chats. Nothing of yours was changed." : error.message || "That did not work. Try again.";
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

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
}
