// Shows the files in chats: in a bubble, open over the whole page, saved and shared to other apps.
// Also the Pictures page in Settings, which has the key for making pictures.
import { PDF, addressOf, answerOf, endingOf, fileOf, knownAddress, readWords, setMost, sizeOf } from "./files.js";
import { el, icon } from "./format.js";
import { toast } from "./panels.js";

// Puts a picture, video or sound in `node` once it is there. One already open shows at once.
function show(node, file, missing) {
  const known = knownAddress(file);
  if (known) return void (node.src = known);
  // One that was sent on another device a moment ago can still be on its way.
  const get = (waits) =>
    addressOf(file).catch(() => null).then((address) => {
      if (address) node.src = address;
      else if (waits.length && navigator.onLine) setTimeout(() => node.isConnected && get(waits.slice(1)), waits[0]);
      else missing();
    });
  get(document.documentElement.dataset.online ? [3000, 10_000, 30_000] : []);
}

const kindLabel = ({ name, size }) => [endingOf(name).toUpperCase(), size && sizeOf(size)].filter(Boolean).join(" · ");

function badge({ name }) {
  const ending = endingOf(name);
  const colours = { pdf: "red", docx: "blue", doc: "blue", xlsx: "green", xls: "green", csv: "green", pptx: "orange", ppt: "orange" };
  const node = el("span", `file-badge ${colours[ending] ?? ""}`, ending.slice(0, 4).toUpperCase() || "FILE");
  node.setAttribute("aria-hidden", "true");
  return node;
}

export function thumbnail(file) {
  const picture = el("img");
  picture.alt = file.seen ? file.seen.slice(0, 200) : "Photo";
  show(picture, file, () => picture.replaceWith(el("span", "missing", "Photo")));
  return picture;
}

// What goes inside a bubble. `busy` says whether it is being made right now, and `again` makes it again.
export function fileBubble(message, { busy, again }) {
  const { file } = message;
  if (!file.id) {
    const node = el("div", `file waiting ${file.kind}`);
    const words = el("span", "file-words");
    if (busy) {
      node.append(el("span", "spinner"));
      words.append(el("strong", "", file.kind === "picture" ? "Making a picture…" : `Writing ${file.name}…`));
    } else {
      node.append(icon("close"));
      words.append(
        el("strong", "", file.kind === "picture" ? "The picture was not made" : `${file.name} was not made`),
        el("small", "", file.failed ?? "It was stopped before it was done."),
      );
      const retry = el("button", "plain", "Try again");
      retry.type = "button";
      retry.addEventListener("click", again);
      words.append(retry);
    }
    node.append(words);
    return node;
  }
  if (file.kind === "picture") {
    const button = el("button", "snap");
    button.type = "button";
    button.ariaLabel = "Open the picture";
    button.style.aspectRatio = `${file.width} / ${file.height}`;
    // A tall picture stays narrow enough to fit.
    button.style.width = `${Math.round(Math.min(330, (380 * file.width) / file.height))}px`;
    if (file.tiny?.startsWith("data:image/")) button.style.background = `url("${file.tiny}") center / cover`;
    button.append(thumbnail(file));
    button.addEventListener("click", () => openFile(message));
    return button;
  }
  if (file.kind === "video" || file.kind === "audio") {
    const node = el("div", `file ${file.kind}`);
    const player = el(file.kind);
    player.controls = true;
    player.preload = "metadata";
    show(player, file, () => player.replaceWith(el("span", "missing", "Not on this device")));
    node.append(player, el("small", "", `${file.name} · ${sizeOf(file.size)}`));
    return node;
  }
  const button = el("button", "file document");
  button.type = "button";
  const words = el("span", "file-words");
  words.append(el("strong", "", file.name), el("small", "", kindLabel(file)));
  button.append(badge(file), words);
  button.addEventListener("click", () => openFile(message));
  return button;
}

// Under a picture of yours that they could not look at: why, and a button to try again.
export function unseen(file, busy, again) {
  const node = el("div", "unseen");
  const words = el("span", "file-words");
  words.append(el("strong", "", "They can't see this picture"), el("small", "", file.unread));
  const retry = el("button", "plain", busy ? "Trying…" : "Try again");
  retry.type = "button";
  retry.disabled = busy;
  retry.addEventListener("click", again);
  node.append(words, retry);
  return node;
}

export async function saveFile(file) {
  const address = await addressOf(file).catch(() => null);
  if (!address) return toast("That file is not on this device yet. Try again when both devices are online.");
  const link = el("a");
  link.href = address;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
}

// Opens the share window of the phone or computer, with WhatsApp, mail and the like in it.
export async function shareFile(file, text = "") {
  const blob = await fileOf(file).catch(() => null);
  if (!blob) return toast("That file is not on this device yet. Try again when both devices are online.");
  const what = { files: [new File([blob], file.name, { type: blob.type })], ...(text && { text }) };
  if (!navigator.canShare?.(what)) {
    await saveFile(file);
    return toast("This browser can't share that file, so it was saved instead");
  }
  await navigator.share(what).catch((error) => {
    if (error.name !== "AbortError") toast("That could not be shared. Save it instead.");
  });
}

let opened = null; // the message whose file is open

async function openFile(message) {
  const { file, text } = message;
  const dialog = document.getElementById("file-viewer");
  const body = document.getElementById("file-body");
  opened = message;
  document.getElementById("file-name").textContent = file.kind === "picture" ? text || "Photo" : file.name;
  document.getElementById("file-about").textContent = kindLabel(file);
  document.getElementById("file-open").hidden = file.type !== PDF;
  body.className = file.kind;
  if (file.kind === "picture") {
    body.replaceChildren(thumbnail(file));
    return dialog.showModal();
  }
  body.replaceChildren(el("p", "file-note", "Opening…"));
  dialog.showModal();
  let shown;
  try {
    const words = await readWords(file, document.querySelector("#routes input:checked")?.value);
    shown = words ? el("div", "paper", words) : el("p", "file-note", "There are no words in this file to show here. Save it to open it in another app.");
  } catch (error) {
    shown = el("p", "file-note", `${error instanceof TypeError ? "There is no connection." : error.message} Save it to open it in another app.`);
  }
  if (opened === message) body.replaceChildren(shown);
}

export function setUpFiles() {
  const dialog = document.getElementById("file-viewer");
  if (!dialog) return;
  const on = (id, act) => document.getElementById(id).addEventListener("click", act);
  on("file-close", () => dialog.close());
  on("file-save", () => saveFile(opened.file));
  on("file-share", () => shareFile(opened.file, opened.text));
  on("file-open", async () => {
    // Opened at once, because a browser blocks a new page that comes later.
    const page = open("", "_blank");
    const address = await addressOf(opened.file).catch(() => null);
    if (page && address) page.location = address;
    else {
      page?.close();
      saveFile(opened.file);
    }
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || event.target.id === "file-body") dialog.close();
  });
  dialog.addEventListener("close", () => {
    opened = null;
    document.getElementById("file-body").replaceChildren();
  });
  fetch("/api/sharing").then((r) => r.json()).then((about) => setMost(about.most)).catch(() => {});
  setUpKey();
}

// Asks for files. `accept` and `camera` are what the browser's own window offers.
export function chooseFiles({ accept = "", camera = false } = {}) {
  const input = Object.assign(document.createElement("input"), { type: "file", multiple: !camera, accept });
  if (camera) input.capture = "environment";
  return new Promise((resolve) => {
    input.addEventListener("change", () => resolve([...input.files]));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

// ---- Settings, Pictures ----

function setUpKey() {
  const $ = (id) => document.getElementById(id);
  const say = (text, result = "") => {
    $("picture-hint").textContent = text;
    $("picture-hint").dataset.result = result;
  };
  const draw = ({ cloudflare, source, nvidia }) => {
    $("picture-state").textContent = cloudflare
      ? source === ".env" ? "Pictures are on. The key comes from your .env file." : "Pictures are on, with your Cloudflare key."
      : nvidia
        ? "Your NVIDIA key can make pictures, but since 19 December 2026 its filter often stops harmless ones. A Cloudflare key works better."
        : "Pictures are off until you add a free key. Documents work without one.";
    $("picture-form").hidden = source === ".env";
    $("picture-remove").hidden = source !== "app";
  };
  const ask = async (method, body) =>
    answerOf(await fetch(method === "GET" ? "/api/sharing" : "/api/picture-key", {
      method,
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }));
  $("pictures").addEventListener("shown", () => {
    say("");
    ask("GET").then(draw, (error) => say(error.message, "bad"));
  });
  $("picture-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("picture-save").disabled = true;
    say("Checking the key with Cloudflare…");
    try {
      const answer = await ask("PUT", { account: $("picture-account").value, token: $("picture-token").value });
      draw(answer);
      $("picture-token").value = $("picture-account").value = "";
      say(answer.unchecked ? `Key saved, but it could not be checked. ${answer.unchecked}.` : "Key saved. Ask someone for a picture.", "good");
    } catch (error) {
      say(`Key not saved. ${error.message}`, "bad");
    }
    $("picture-save").disabled = false;
  });
  $("picture-remove").addEventListener("click", async () => {
    try {
      draw(await ask("DELETE"));
      say("Key removed.");
    } catch (error) {
      say(error.message, "bad");
    }
  });
}
