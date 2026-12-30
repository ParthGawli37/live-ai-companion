// Settings > Use on your phone: sends everything on this computer to your online TalkVerse.
import { savedFiles, shareUnsent } from "./files.js";
import { allSaved } from "./library.js";
import { toast } from "./panels.js";
import { copyOf, join, signOut, trade } from "./sync.js";
import { savedSounds } from "./voice.js";

const $ = (id) => document.getElementById(id);

const SLOW = 120_000; // one request that takes longer is stuck

async function ask(method, path, body, type = "application/json") {
  let response;
  try {
    response = await fetch(`/api/online${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": type },
      body: body instanceof Blob || body === undefined ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(SLOW),
    });
  } catch (error) {
    if (error.name === "TimeoutError") throw new Error("The internet is too slow or stopped. Press Send everything again. It goes on where it was.");
    throw new Error("TalkVerse is not running. Start it with talk, then try again.");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "That did not work. Try again.");
  return data;
}

// Sends several at a time and each at most twice. Returns how many could not be sent.
async function sendAll(list, count = () => {}) {
  const left = [...list];
  let [done, lost] = [0, 0];
  const one = async () => {
    for (let next; (next = left.shift()); count((done += 1))) {
      const send = () => ask("PUT", ...next);
      await send().catch(send).catch(() => (lost += 1));
    }
  };
  await Promise.all(Array.from({ length: 5 }, one));
  return lost;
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
    say("Sending your keys...");
    const there = await ask("POST", "/connect", { address: $("move-address").value, password: $("move-password").value });
    const own = (name) => [`/own?name=${encodeURIComponent(name)}`];
    // First what the phone needs to start. Pictures and sound can take a while.
    say("Sending your contacts...");
    if (await sendAll(there.first.map(own))) throw new Error("Your contacts could not be sent. Press Send everything again.");
    say("Sending your chats and settings...");
    // Another device may have written there already, so both are put together. This happens in a copy:
    // the chats on this computer stay as they are.
    const copy = copyOf(localStorage);
    const chats = Object.values(JSON.parse(copy.getItem("chats")) ?? {}).filter((chat) => chat?.log?.length).length;
    await trade(copy, { rev: 0, items: {} }, (body) => ask("POST", "/saved", body), () => true, join);
    await ask("PUT", "", { online: true });
    showAddress(there.address);
    const ready = `Your keys and ${chats} ${chats === 1 ? "chat" : "chats"} are online, so you can use your phone now.`;

    const missing = (saved, known) => saved.filter(([id]) => !known.includes(id));
    const more = [
      ...missing(await savedSounds(), there.sounds).map(([id, blob]) => [`/sounds/${id}`, blob, blob.type]),
      ...missing(await savedFiles(), there.shared).map(([id, blob]) => [`/files/${id}`, blob, "application/octet-stream"]),
      ...there.pictures.map(own),
    ];
    const count = (done) => say(`${ready} Sending pictures and sound, ${done} of ${more.length}. Keep this page open.`);
    if (more.length) count(0);
    // The lists of pictures go last, when the pictures are there.
    const lost = (await sendAll(more, count)) + (await sendAll(there.last.map(own)));
    $("move-password").value = "";
    const big = there.too_big ? ` Too big to go online: ${there.too_big} ${there.too_big === 1 ? "picture" : "pictures"}.` : "";
    say((lost ? `${ready} ${lost} pictures or sounds could not be sent. Press Send everything again to send only those.` : `Done. Everything is online, with ${chats} ${chats === 1 ? "chat" : "chats"} from this computer.`) + big);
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
  await Promise.all([shareUnsent(), allSaved()]).then(signOut).catch(() => toast("Your latest messages are not online yet. Try again when you have signal."));
  $("sign-out").disabled = false;
});
