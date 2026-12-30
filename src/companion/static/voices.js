// Choosing a Fish Audio voice for someone, and saving the Fish Audio key.
import { DEVICE, el } from "./format.js";
import { go, sure, toast } from "./panels.js";
import { asTable, kind, sharing, state } from "./voice-list.js";
import { silence, speedFor } from "./voice.js";

const LOCAL = "Voices are made online. Pick another option than This computer in Settings, under Replies.";
const $ = (id) => document.getElementById(id);

async function send(method, path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("The app is not running. Start it again.");
  }
  if (response.status === 204) return null;
  if (response.ok && response.headers.get("content-type") === "audio/mpeg") {
    const said = decodeURIComponent(response.headers.get("X-Said") ?? "");
    return { blob: await response.blob(), said: { text: said, pace: Number(response.headers.get("X-Pace")) || 1 } };
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.reason ? `${answer.reason}.` : "That did not work. Try again."), { answer });
  return answer;
}

const RIGHTS = {
  own: "It's my own voice",
  permission: "The speaker gave me permission",
  licence: "I have a licence for it",
};

let playing = null;

// At the speed they have in calls and voice messages.
async function play({ blob, said }) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const speed = await blob.arrayBuffer().then((data) => context.decodeAudioData(data)).then((sound) => speedFor(sound, said), () => 1);
  silence();
  playing?.pause();
  const url = URL.createObjectURL(blob);
  playing = new Audio(url);
  playing.preservesPitch = true;
  playing.defaultPlaybackRate = playing.playbackRate = speed;
  playing.addEventListener("ended", () => URL.revokeObjectURL(url));
  return playing.play();
}

function button(className, label, act) {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("click", act);
  return node;
}

// The part of someone's contact page about their voice. `isLocal` says whether everything has to
// stay on this computer.
export function voiceCard(person, isLocal) {
  const card = el("div", "card voice-card");
  const path = `voices/${encodeURIComponent(person.id)}`;
  const now = el("p");
  const hint = el("p", "small");
  hint.role = "status";
  const form = el("form");
  const input = el("input");
  Object.assign(input, { type: "text", maxLength: 500, autocomplete: "off", spellcheck: false });
  input.placeholder = "Paste a voice code or link";
  input.setAttribute("aria-label", `Fish Audio voice code or link for ${person.name}`);
  const save = el("button", "main", "Save");
  save.disabled = true;

  // Asked about a voice that isn't a designed one.
  const rights = el("fieldset", "rights");
  rights.hidden = true;
  const source = el("input");
  Object.assign(source, { type: "text", maxLength: 300, placeholder: "Whose voice, and from where" });
  source.setAttribute("aria-label", "Whose voice it is, and where your right to use it comes from");
  rights.append(
    el("legend", "", "Why you may use this voice"),
    ...Object.entries(RIGHTS).map(([value, label]) => {
      const line = el("label");
      const radio = Object.assign(el("input"), { type: "radio", name: "rights", value });
      line.append(radio, label);
      return line;
    }),
    source,
    el("p", "small", "Voice details are checked against names already known to this app."),
  );
  const wish = () => ({ voice: input.value, rights: form.elements.rights.value || null, source: source.value });
  const askRights = ({ answer }) => {
    if (answer?.ask_rights) rights.hidden = false;
  };

  // Plays the voice they have now, or with `pasted` the one in the box before it is saved.
  const tester = (label, pasted) => {
    const node = button("plain", label, async () => {
      if (isLocal()) {
        hint.textContent = LOCAL;
        return;
      }
      node.disabled = true;
      hint.textContent = "Getting the voice…";
      try {
        const sound = await send("POST", `${path}/test`, pasted ? wish() : { voice: "" });
        hint.textContent = pasted ? "Like it? Press Save to keep it." : "";
        // Someone who has gone to another page meanwhile doesn't want to hear it.
        if (card.isConnected) await play(sound);
        refresh();
      } catch (error) {
        hint.textContent = error.message;
        if (pasted) askRights(error);
      }
      node.disabled = pasted && !input.value.trim();
    });
    return node;
  };
  const test = tester("Test voice", false);
  const testCode = tester("Test code", true);
  testCode.disabled = true;
  form.append(input, rights, testCode, save);
  input.addEventListener("input", () => {
    save.disabled = testCode.disabled = !input.value.trim();
    // An answer is about one voice only.
    rights.hidden = true;
    source.value = "";
    for (const radio of rights.querySelectorAll("[type=radio]")) radio.checked = false;
    hint.textContent = "";
  });

  function show(title, given) {
    if (title) now.textContent = `Your choice: ${title}`;
    else now.textContent = `App-selected: ${given ?? "a designed voice that fits them"}`;
  }
  const refresh = () => send("GET", path).then(({ title, given }) => show(title, given), () => {});
  show(null);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    hint.textContent = "Checking the voice…";
    try {
      const { title } = await send("PUT", path, wish());
      show(title);
      input.value = "";
      rights.hidden = true;
      testCode.disabled = true;
      hint.textContent = `Saved. ${person.name} keeps this voice in calls, voice messages and groups.`;
    } catch (error) {
      hint.textContent = `${error.message} ${person.name}'s voice stays as it was.`;
      askRights(error);
      save.disabled = false;
    }
  });

  const rule = el("p", "small",
    "Designed voices work right away. Other voices require you to confirm ownership, the speaker's permission or a licence, and explain the source. Voices identified as real people or characters require permission or a licence; an inspired-by profile does not bypass this check.");
  const key = button("link", "Fish Audio key", () => {
    document.body.classList.remove("in-chat");
    go("settings", { focus: false });
    go("voices");
  });
  const buttons = el("div", "buttons");
  buttons.append(test);
  card.append(el("h3", "", "Voice in calls and voice messages"), now, buttons, form, hint, rule, key);
  refresh();
  return card;
}

// ---- The key, in Settings ----

const SOURCES = {
  app: `Your key is saved on this ${DEVICE}.`,
  ".env": "Your key comes from the .env file. Change it there.",
  "environment variable": "Your key was found on this computer, saved with setx. A key saved here is used instead of it.",
};

function drawKey({ saved, source }) {
  $("fish-state").textContent = saved ? (SOURCES[source] ?? "A key is saved.") : "No key yet, so nobody can be heard.";
  $("fish-form").hidden = source === ".env";
  $("fish-remove").hidden = source !== "app";
}

// `result` is "good" or "bad" once it is known how it went.
function tellKey(text, result = "") {
  $("fish-hint").textContent = text;
  $("fish-hint").dataset.result = result;
}

$("voices").addEventListener("shown", async () => {
  $("fish-key").value = "";
  tellKey("");
  try {
    drawKey(await send("GET", "fish-key"));
  } catch (error) {
    tellKey(error.message, "bad");
  }
  drawEveryone();
});

$("fish-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("fish-save").disabled = true;
  tellKey("Checking the key with Fish Audio…");
  try {
    const answer = await send("PUT", "fish-key", { key: $("fish-key").value });
    drawKey(answer);
    drawEveryone();
    $("fish-key").value = "";
    if (answer.unchecked) tellKey(`Key saved, but it could not be checked. ${answer.unchecked}.`, "good");
    else tellKey("Key saved. It works.", "good");
  } catch (error) {
    tellKey(`Key not saved. ${error.message}`, "bad");
  }
  $("fish-save").disabled = false;
});

$("fish-remove").addEventListener("click", async () => {
  if (!(await sure("Remove the Fish Audio key?", "Nobody can be heard without it. Voice messages you already have still play.", "Remove key"))) return;
  try {
    drawKey(await send("DELETE", "fish-key"));
    drawEveryone();
    tellKey("");
    toast("Key removed");
  } catch (error) {
    tellKey(error.message, "bad");
  }
});

// ---- Everyone's voices, in Settings ----

let everyone = [];
let isLocal = () => false;
let asked = 0;

// `local` says whether everything has to stay on this computer.
export const setUpVoices = (local) => (isLocal = local);

function row(person) {
  const node = el("li");
  const status = el("span", "state", person.error ? `Voice needs attention: ${person.error}` : state(person, sharing(person, everyone)));
  const test = button("plain voice-row-test", "Test", async () => {
    if (isLocal()) return toast(LOCAL);
    test.disabled = true;
    try {
      const sound = await send("POST", `voices/${encodeURIComponent(person.id)}/test`, { voice: "" });
      if (!$("voices").hidden) await play(sound);
      await drawEveryone();
    } catch (error) {
      toast(error.message);
    }
    test.disabled = false;
  });
  test.setAttribute("aria-label", `Test ${person.name}'s voice`);
  test.hidden = !person.voice;

  const editor = voiceCard(person, isLocal);
  editor.hidden = true;
  const change = button("plain voice-row-change", "Change voice", () => {
    editor.hidden = !editor.hidden;
    change.textContent = editor.hidden ? "Change voice" : "Close editor";
    if (!editor.hidden) editor.querySelector("input")?.focus();
  });
  change.setAttribute("aria-label", `Change ${person.name}'s voice from Settings`);

  node.append(el("strong", "", person.name), test, change, el("span", "", person.about));
  node.append(el("span", "small", kind(person)), el("span", "small", person.style && `Speaks: ${person.style}`));
  if (person.voice) node.append(el("span", "small", `Voice: ${person.voice.title}`), el("code", "", person.voice.id));
  node.append(status, editor);
  return node;
}

async function drawEveryone() {
  const turn = ++asked;
  if (!everyone.length) $("everyone-state").textContent = "Looking for voices that fit everyone. The first time takes a little while…";
  try {
    const { key, problem, people } = await send("GET", "voices");
    if (turn !== asked) return;
    everyone = people;
    const ready = people.filter((p) => p.voice).length;
    $("everyone-state").textContent = !key
      ? "Save your key above, and the app gives each of them a voice of their own."
      : `${ready} of ${people.length} have a voice.${problem ? ` Some voice assignments need attention: ${problem}` : ""}`;
    $("everyone").replaceChildren(...people.map(row));
    $("everyone-copy").hidden = !ready;
  } catch (error) {
    if (turn === asked) $("everyone-state").textContent = error.message;
  }
}

$("everyone-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(asTable(everyone));
    toast("List copied");
  } catch {
    toast("The list could not be copied.");
  }
});
