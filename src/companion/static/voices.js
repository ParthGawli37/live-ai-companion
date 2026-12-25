// Choosing a Fish Audio voice for someone, and saving the Fish Audio key.
import { el } from "./format.js";
import { go, sure, toast } from "./panels.js";
import { silence } from "./voice.js";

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
  if (response.ok && response.headers.get("content-type") === "audio/mpeg") return response.blob();
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.reason ? `${answer.reason}.` : "That did not work. Try again.");
  return answer;
}

let playing = null;

function play(blob) {
  silence();
  playing?.pause();
  const url = URL.createObjectURL(blob);
  playing = new Audio(url);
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

  // Plays the voice they have now, or with `pasted` the one in the box before it is saved.
  const tester = (label, pasted) => {
    const node = button("plain", label, async () => {
      if (isLocal()) {
        hint.textContent = "Voices are made online. Pick another option than This computer in Settings, under Replies.";
        return;
      }
      node.disabled = true;
      hint.textContent = "Getting the voice…";
      try {
        const sound = await send("POST", `${path}/test`, { voice: pasted ? input.value : "" });
        hint.textContent = pasted ? "Like it? Press Save to keep it." : "";
        // Someone who has gone to another page meanwhile doesn't want to hear it.
        if (card.isConnected) await play(sound);
      } catch (error) {
        hint.textContent = error.message;
      }
      node.disabled = pasted && !input.value.trim();
    });
    return node;
  };
  const test = tester("Test voice", false);
  const testCode = tester("Test code", true);
  testCode.disabled = true;
  const automatic = button("plain", "Back to automatic", async () => {
    try {
      await send("DELETE", path);
      show(null);
      hint.textContent = "The app picks a voice again.";
    } catch (error) {
      hint.textContent = error.message;
    }
  });
  form.append(input, testCode, save);
  input.addEventListener("input", () => {
    save.disabled = testCode.disabled = !input.value.trim();
    hint.textContent = "";
  });

  function show(title) {
    now.textContent = title ? `Your choice: ${title}` : "Automatic: a designed voice that fits them";
    automatic.hidden = !title;
  }
  show(null);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    hint.textContent = "Checking the voice…";
    try {
      const { title } = await send("PUT", path, { voice: input.value });
      show(title);
      input.value = "";
      testCode.disabled = true;
      hint.textContent = `Saved. ${person.name} keeps this voice in calls, voice messages and groups.`;
    } catch (error) {
      hint.textContent = `${error.message} ${person.name}'s voice stays as it was.`;
      save.disabled = false;
    }
  });

  const rule = el("p", "small", "Only designed voices work here, not copies of a real person's voice.");
  const key = button("link", "Fish Audio key", () => {
    document.body.classList.remove("in-chat");
    go("settings", { focus: false });
    go("voices");
  });
  const buttons = el("div", "buttons");
  buttons.append(test, automatic);
  card.append(el("h3", "", "Voice in calls and voice messages"), now, buttons, form, hint, rule, key);
  send("GET", path).then(({ title }) => show(title), () => {});
  return card;
}

// ---- The key, in Settings ----

const SOURCES = {
  app: "Your key is saved on this computer.",
  ".env": "Your key comes from the .env file. Change it there.",
  "environment variable": "Your key was found on this computer, saved with setx. A key saved here is used instead of it.",
};

function drawKey({ saved, source }) {
  $("fish-state").textContent = saved ? (SOURCES[source] ?? "A key is saved.") : "No key yet, so people use your computer's own voice.";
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
});

$("fish-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("fish-save").disabled = true;
  tellKey("Checking the key with Fish Audio…");
  try {
    const answer = await send("PUT", "fish-key", { key: $("fish-key").value });
    drawKey(answer);
    $("fish-key").value = "";
    if (answer.unchecked) tellKey(`Key saved, but it could not be checked. ${answer.unchecked}.`, "good");
    else tellKey("Key saved. It works.", "good");
  } catch (error) {
    tellKey(`Key not saved. ${error.message}`, "bad");
  }
  $("fish-save").disabled = false;
});

$("fish-remove").addEventListener("click", async () => {
  if (!(await sure("Remove the Fish Audio key?", "People then use your computer's own voice.", "Remove key"))) return;
  try {
    drawKey(await send("DELETE", "fish-key"));
    tellKey("");
    toast("Key removed");
  } catch (error) {
    tellKey(error.message, "bad");
  }
});
