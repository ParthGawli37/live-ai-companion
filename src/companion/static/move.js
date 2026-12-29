// Settings > Use on your phone: sends everything on this computer to your online TalkVerse.
import { savedFiles, shareUnsent } from "./files.js";
import { toast } from "./panels.js";
import { copyOf, join, signOut, trade } from "./sync.js";
import { savedSounds } from "./voice.js";

const $ = (id) => document.getElementById(id);

async function ask(method, path, body, type = "application/json") {
  let response;
  try {
    response = await fetch(`/api/online${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": type },
      body: body instanceof Blob || body === undefined ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error("TalkVerse is not running. Start it with talk, then try again.");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "That did not work. Try again.");
  return data;
}

function showAddress(address) {
  $("move-done").hidden = !address;
  if (!address) return;
  $("move-link").href = $("move-link").textContent = address;
  $("move-address").value = address;
}

$("phone").addEventListener("shown", async () => {
  if (document.documentElement.dataset.online) return;
  $("move-hint").textContent = "";
  showAddress((await ask("GET", "").catch(() => null))?.address);
});

$("move-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const say = (text) => ($("move-hint").textContent = text);
  $("move-send").disabled = true;
  try {
    say("Sending your keys, contacts and pictures...");
    const { address } = await ask("POST", "/connect", { address: $("move-address").value, password: $("move-password").value });
    say("Sending your chats and settings...");
    // Another device may have written there already, so both are put together. This happens in a copy:
    // the chats on this computer stay as they are.
    const copy = copyOf(localStorage);
    const chats = Object.values(JSON.parse(copy.getItem("chats")) ?? {}).filter((chat) => chat?.log?.length).length;
    await trade(copy, { rev: 0, items: {} }, (body) => ask("POST", "/saved", body), () => true, join);
    const sounds = await savedSounds();
    let missed = 0;
    for (const [i, [id, blob]] of sounds.entries()) {
      say(`Sending voice messages, ${i + 1} of ${sounds.length}...`);
      await ask("PUT", `/sounds/${id}`, blob, blob.type).catch(() => missed++);
    }
    const files = await savedFiles();
    let missedFiles = 0;
    for (const [i, [id, blob]] of files.entries()) {
      say(`Sending pictures and documents, ${i + 1} of ${files.length}...`);
      await ask("PUT", `/files/${id}`, blob, "application/octet-stream").catch(() => missedFiles++);
    }
    await ask("PUT", "", { online: true });
    $("move-password").value = "";
    const lost = [missed && `${missed} voice messages`, missedFiles && `${missedFiles} pictures or documents`].filter(Boolean);
    say(lost.length ? `Done, but ${lost.join(" and ")} could not be sent. Press Send again to retry.` : `Done. Everything is online, with ${chats} ${chats === 1 ? "chat" : "chats"} from this computer.`);
    showAddress(address);
  } catch (error) {
    say(error.message);
  } finally {
    $("move-send").disabled = false;
  }
});

$("move-stop").addEventListener("click", async () => {
  try {
    await ask("PUT", "", { online: false });
    showAddress(null);
    toast("Typing talk opens the copy on this computer again");
  } catch (error) {
    toast(error.message);
  }
});

$("sign-out").addEventListener("click", async () => {
  $("sign-out").disabled = true;
  await shareUnsent().then(signOut).catch(() => toast("Your latest messages are not online yet. Try again when you have signal."));
  $("sign-out").disabled = false;
});
