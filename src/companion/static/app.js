const $ = (id) => document.getElementById(id);
const input = $("input");
const scroller = $("scroll");

let messages = [];
let routes = [];
let people = [];
let lastSpeaker = null;
let active = null; // the AbortController of the reply being written, if any

// ---- Who you talk to ----

const person = () => people.find((p) => p.id === $("person").value);

function choosePerson(id) {
  $("person").value = id;
  localStorage.setItem("person", id);
  const { name, inspired_by, character_from } = person();
  $("inspired").textContent = inspired_by
    ? `An AI inspired by ${inspired_by}${character_from ? `, a character from ${character_from}` : ""}`
    : "";
  input.placeholder = `Say something to ${name}`;
  for (const button of $("people").children) {
    button.setAttribute("aria-pressed", String(button.dataset.person === id));
  }
}

async function loadPeople() {
  const data = await (await fetch("/api/personalities")).json();
  people = data.personalities;
  if (data.problems.length) {
    $("note").textContent = `Skipped a personality. ${data.problems.join(". ")}`;
  }
  if (!people.length) return;
  for (const p of people) {
    $("person").append(new Option(p.name, p.id));
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.person = p.id;
    line(button, "strong", "", p.name);
    line(button, "span", "", p.summary);
    button.addEventListener("click", () => {
      choosePerson(p.id);
      input.focus();
    });
    $("people").append(button);
  }
  const saved = localStorage.getItem("person");
  choosePerson((people.find((p) => p.id === saved) ?? people[0]).id);
  $("with").hidden = false;
}

$("person").addEventListener("change", () => {
  choosePerson($("person").value);
  input.focus();
});

// ---- Who answers ----

function routeLabel(value, text, { disabled = false, hint = "" } = {}) {
  const label = document.createElement("label");
  label.dataset.route = value;
  label.title = hint;
  const radio = document.createElement("input");
  Object.assign(radio, { type: "radio", name: "route", value, disabled });
  const lamp = document.createElement("span");
  lamp.className = "lamp";
  label.append(radio, ...(value ? [lamp] : []), text);
  return label;
}

function chosenRoute() {
  return document.querySelector("#routes input:checked")?.value || null;
}

async function loadRoutes() {
  routes = await (await fetch("/api/routes")).json();
  const saved = localStorage.getItem("route") ?? "";
  $("routes").append(routeLabel("", "Automatic"));
  for (const r of routes) {
    const hint = r.configured ? r.model : `No key found. Add ${r.key_env} to the .env file to use this`;
    $("routes").append(routeLabel(r.id, r.label, { disabled: !r.configured, hint }));
  }
  const radios = [...document.querySelectorAll("#routes input:enabled")];
  (radios.find((x) => x.value === saved) ?? radios[0]).checked = true;

  if (!routes.some((r) => r.configured && !r.local)) {
    $("setup").textContent =
      "No free API keys found, so only the model on this computer can answer. " +
      "Save a key in Sentinel or add one to the .env file, then restart for faster replies.";
    $("setup").hidden = false;
  }
}

$("routes").addEventListener("change", () => {
  localStorage.setItem("route", chosenRoute() ?? "");
  const local = routes.find((r) => r.id === chosenRoute())?.local;
  $("note").textContent = local ? "Messages stay on this computer." : "";
});

function light(id) {
  for (const label of document.querySelectorAll("#routes label")) {
    label.classList.toggle("lit", Boolean(id) && label.dataset.route === id);
  }
}

// ---- Conversation ----

function add(role, text = "") {
  const p = document.createElement("p");
  p.className = `message ${role}`;
  p.textContent = text;
  $("chat").append(p);
  return p;
}

function line(parent, tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
}

const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
const toBottom = () => scroller.scrollTo(0, scroller.scrollHeight);

async function* events(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const text of lines) if (text) yield JSON.parse(text);
  }
}

async function ask(text) {
  const controller = new AbortController();
  active = controller;
  $("welcome").hidden = true;
  $("new-chat").hidden = false;
  $("send").textContent = "Stop";
  $("note").textContent = "";

  messages.push({ role: "user", content: text });
  add("user", text);
  const speaker = person();
  // Name the speaker only when it changes, so a normal chat stays uncluttered.
  let nameTag = null;
  const previousSpeaker = lastSpeaker;
  if (speaker && speaker.id !== lastSpeaker) {
    nameTag = add("speaker", speaker.name);
    nameTag.className = "speaker";
    lastSpeaker = speaker.id;
  }
  const bubble = add("assistant");
  bubble.classList.add("waiting");
  const words = document.createTextNode("");
  bubble.append(words);
  toBottom();

  const switched = [];
  let answeredBy = "";
  let problem = "";
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, route: chosenRoute(), personality: speaker?.id }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`The message could not be sent (${response.status}).`);
    for await (const event of events(response)) {
      const follow = nearBottom();
      if (event.type === "switch") {
        switched.push(`${event.label}: ${event.reason}`);
      } else if (event.type === "start") {
        bubble.classList.remove("waiting");
        light(event.route);
        answeredBy = `${event.label} answered in ${(event.wait_ms / 1000).toFixed(1)} s`;
      } else if (event.type === "token") {
        words.data += event.text;
      } else if (event.type === "error") {
        problem = event.message;
      }
      if (follow) toBottom();
    }
  } catch (error) {
    if (error.name !== "AbortError") {
      problem = error instanceof TypeError
        ? "The companion is not running. Start it again, then resend."
        : error.message;
    }
  }

  // "New chat" was pressed while this reply was still arriving.
  if (active !== controller) return;
  active = null;
  $("send").textContent = "Send";
  light(null);
  bubble.classList.remove("waiting");
  if (words.data) {
    messages.push({ role: "assistant", content: words.data, by: speaker?.id });
  } else {
    // Nothing came back, so leave the message out of the history and put it back in the box.
    messages.pop();
    if (!input.value) input.value = text;
    resize();
    if (!problem) {
      bubble.remove();
      nameTag?.remove();
      lastSpeaker = previousSpeaker;
    }
  }
  if (switched.length && answeredBy) {
    line(bubble, "small", "", `Switched automatically. ${switched.join(". ")}.`);
  }
  if (problem) line(bubble, "span", "problem", problem);
  $("note").textContent = answeredBy;
  toBottom();
}

function resize() {
  input.style.height = "auto";
  input.style.height = `${input.scrollHeight}px`;
}

input.addEventListener("input", resize);
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!active) $("composer").requestSubmit();
  }
});

$("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  if (active) {
    active.abort();
    return;
  }
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  resize();
  ask(text);
});

$("new-chat").addEventListener("click", () => {
  const running = active;
  active = null;
  running?.abort();
  messages = [];
  lastSpeaker = null;
  $("chat").replaceChildren();
  $("welcome").hidden = false;
  $("new-chat").hidden = true;
  $("send").textContent = "Send";
  $("note").textContent = "";
  light(null);
  input.focus();
});

Promise.all([loadPeople(), loadRoutes()]).catch(() => {
  $("note").textContent = "The companion is not running. Start it, then reload this page.";
});
