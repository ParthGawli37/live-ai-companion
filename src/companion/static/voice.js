// Voice messages: recording, saving, drawing and playing them.
//
// A voice message is a normal message with `voice: { id, seconds, bars }` added. Its `text` is what
// was said. The sound itself is kept in the browser's IndexedDB under `id`, because it is too big
// for the storage the chats use. `voice.builtIn` says why one has no sound: Fish Audio could not make
// it yet. The page gets it later, unless it has `voice.lasting`, for example because there is no key.
// Where the app runs on this device, its server also keeps the sound as a file (voice_files.py).
import { fileForModel, fileLine } from "./files.js";
import { el, plain } from "./format.js";
import { SLOWEST, captions, edges, getSpeech, naturalSeconds, playSpeed, spoken } from "./speech.js";
import { openStore } from "./store.js";

const BARS = 36;
const LONGEST = 5 * 60; // seconds

// ---- Text ----

// What a line says if it is marked as a voice message, or null if it is not.
export function takeVoice(line) {
  const match = line.match(/^\s*(?:🎤\s*)?(?:[[(]voice(?: ?(?:message|note))?(?:[:,]\s*([\p{L}, ]+))?[\])]|\*voice(?: ?(?:message|note))?\*):?\s*(.*)$/isu);
  return match && (match[1] ? `[${match[1].trim()}] ${match[2]}`.trim() : match[2]);
}

// The message as the model reads it.
export function forModel(message) {
  if (message.file) return fileForModel(message);
  return message.voice ? `[voice] ${message.text || "(You could not make out the words.)"}` : message.text;
}

export function preview(message) {
  if (message.deleted) return "You deleted this message";
  if (message.voice) return `🎤 Voice message (${length(lasts(message))})`;
  const text = plain(message.text);
  return message.file ? fileLine({ ...message, text }) : text;
}

// Voices from Fish Audio are slowed down to how fast people talk. A recording of yours is not.
const speedOf = ({ text, role, voice }) =>
  role !== "assistant" || voice.builtIn ? (voice.speed ?? 1) : Math.max(SLOWEST, voice.speed ?? playSpeed(voice.seconds, naturalSeconds(text ?? "")));

export function speedFor(sound, { text, pace }) {
  const [from, to] = edges(sound.getChannelData(0), sound.sampleRate);
  return playSpeed(to - from, naturalSeconds(text, pace));
}

const lasts = (message) => message.voice.seconds / speedOf(message);

export function length(seconds) {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

// Loudness over time as whole numbers from 1 to 9.
export function loudnessBars(samples, count = BARS) {
  const size = samples.length / count;
  const levels = Array.from({ length: count }, (_, i) => {
    const part = samples.subarray(Math.floor(i * size), Math.floor((i + 1) * size));
    return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / (part.length || 1));
  });
  const loudest = Math.max(...levels) || 1;
  return levels.map((level) => Math.max(1, Math.round((level / loudest) * 9)));
}

// ---- Saved sound ----

const store = openStore("voice", ["sounds"]);
const sounds = (mode, act) => store(mode, "sounds", act);

// The online TalkVerse keeps the sounds too, so that your other devices can play them.
const online = () => Boolean(globalThis.document?.documentElement.dataset.online);
const UNSENT = "unsent-sounds";
const unsent = () => JSON.parse(localStorage.getItem(UNSENT) ?? "[]");
const setUnsent = (ids) => localStorage.setItem(UNSENT, JSON.stringify(ids));

async function share(id, blob) {
  const response = await fetch(`/api/sounds/${id}`, { method: "PUT", headers: { "Content-Type": blob.type }, body: blob });
  // A sound the server will never take is not sent again.
  if (response.ok || [413, 422].includes(response.status)) setUnsent(unsent().filter((other) => other !== id));
}

async function shareUnsent() {
  for (const id of unsent()) {
    const blob = await sounds("readonly", (store) => store.get(id));
    if (blob) await share(id, blob);
    else setUnsent(unsent().filter((other) => other !== id));
  }
}
if (online()) {
  shareUnsent().catch(() => {});
  addEventListener("online", () => shareUnsent().catch(() => {}));
  // A new database (see sync.js) gets the sounds it does not have.
  document.addEventListener("moved", async () => {
    const there = (await (await fetch("/api/moved")).json()).sounds;
    const here = await sounds("readonly", (store) => store.getAllKeys());
    setUnsent([...new Set([...unsent(), ...here.filter((id) => !there.includes(id))])]);
    await shareUnsent();
  });
}

// Every sound this browser has, as [id, blob].
export async function savedSounds() {
  const ids = await sounds("readonly", (store) => store.getAllKeys());
  return Promise.all(ids.map(async (id) => [id, await sounds("readonly", (store) => store.get(id))]));
}

// Sounds from a backup, as [id, how to get it]. What is here already stays.
export async function putSounds(list) {
  const here = new Set(await sounds("readonly", (store) => store.getAllKeys()));
  for (const [id, get] of list) {
    if (here.has(id)) continue;
    const blob = await get();
    await sounds("readwrite", (store) => store.put(blob, id));
    if (online()) setUnsent([...unsent(), id]);
  }
}

// Puts one here that another computer made. See github.js.
export const takeSound = (id, blob) => sounds("readwrite", (store) => store.put(blob, id));

// A sound by its id, also when it was made on another device.
async function soundOf(id) {
  const blob = await sounds("readonly", (store) => store.get(id));
  if (blob) return blob;
  const response = await fetch(online() ? `/api/sounds/${id}` : `/api/voice-files/${id}`);
  if (!response.ok) return null;
  const found = await response.blob();
  await sounds("readwrite", (store) => store.put(found, id)).catch(() => {});
  return found;
}

// `said` is given for a voice from Fish Audio: the words and the pace of the person.
async function keep(blob, said, id = crypto.randomUUID()) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const sound = await context.decodeAudioData(await blob.arrayBuffer());
  await sounds("readwrite", (store) => store.put(blob, id));
  if (online()) {
    setUnsent([...unsent(), id]);
    share(id, blob).catch(() => {}); // tried again when the app opens or the signal is back
  }
  const voice = { id, seconds: sound.duration, bars: loudnessBars(sound.getChannelData(0)) };
  return said ? { ...voice, speed: speedFor(sound, said) } : voice;
}

// Deletes the sound of messages that are gone. Takes every message that still exists.
export async function forget(messages) {
  const used = new Set(messages.map((m) => m.voice?.id));
  const saved = await sounds("readonly", (store) => store.getAllKeys());
  const old = saved.filter((id) => !used.has(id));
  if (old.length) await sounds("readwrite", (store) => void old.forEach((id) => store.delete(id)));
  const place = online() ? "sounds" : "voice-files";
  await Promise.all(old.map((id) => fetch(`/api/${place}/${id}`, { method: "DELETE" })));
}

// ---- Making and hearing ----

const WAITS = [1500, 5000]; // before the second and third try
let line = Promise.resolve(); // one at a time, because Fish Audio refuses many at once

// Has a personality say something. Always gives a voice, but its sound may be missing.
export async function makeVoice(text, personality, signal, id = crypto.randomUUID()) {
  const words = spoken(text).slice(0, 2000);
  try {
    const turn = line.then(() => (signal?.throwIfAborted(), getSpeech(words, personality, { signal, waits: WAITS, id })));
    line = turn.catch(() => {});
    const { blob, pace } = await turn;
    return await keep(blob, { text: words, pace }, id);
  } catch (error) {
    if (signal?.aborted) throw error;
    const seconds = Math.max(1, captions(text).split(" ").length / 2.6);
    return { id, seconds, bars: [], builtIn: error.message, ...(error.lasting && { lasting: true }) };
  }
}

// Whether a message still has to get its sound.
export const isMissing = ({ role, voice, text, deleted }) =>
  Boolean(role === "assistant" && voice?.builtIn && text && !deleted);

// Gets the sound a message is missing. Returns whether it has it now.
export async function complete(message, personality) {
  const before = message.voice;
  const voice = await makeVoice(message.text, personality, undefined, before.id);
  if (message.voice === before && playing?.id !== before.id) message.voice = voice;
  return !message.voice.builtIn;
}

// What was said in a recorded message, or "" if no words could be made out.
export async function transcribe({ id }, signal) {
  const blob = await soundOf(id);
  if (!blob) return "";
  const response = await fetch("/api/listen", {
    method: "POST",
    headers: { "Content-Type": blob.type },
    body: blob,
    signal,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.reason ?? "The voice message could not be heard.");
  return data.text;
}

// ---- Playing ----

const audio = globalThis.Audio && new Audio();
const opened = new Set(); // messages whose words are shown
let playing = null; // { id, part, stop } with `part` from 0 to 1

export const isPlaying = () => Boolean(playing);

function draw(id, root = document) {
  for (const node of root.querySelectorAll(`[data-voice="${id}"]`)) {
    const part = playing?.id === id ? playing.part : 0;
    node.classList.toggle("playing", playing?.id === id);
    node.querySelector(".play").setAttribute("aria-label", playing?.id === id ? "Stop" : "Play");
    const bars = node.querySelector(".bars").children;
    for (let i = 0; i < bars.length; i++) bars[i].classList.toggle("heard", i < part * bars.length);
  }
}

export function silence() {
  const last = playing;
  playing = null;
  last?.stop();
  if (last) draw(last.id);
}

// Returns why it can't be played, or nothing.
async function play(message, from = 0) {
  const { voice } = message;
  silence();
  const mine = (playing = { id: voice.id, part: from, stop() {} });
  draw(voice.id);
  const done = () => playing === mine && silence();
  const blob = voice.builtIn ? null : await soundOf(voice.id).catch(() => null);
  if (playing !== mine) return;
  if (!blob) {
    done();
    return "The saved sound is gone.";
  }
  const url = URL.createObjectURL(blob);
  mine.stop = () => {
    audio.onerror = null;
    audio.pause();
    URL.revokeObjectURL(url);
  };
  audio.src = url;
  audio.preservesPitch = true;
  audio.defaultPlaybackRate = audio.playbackRate = speedOf(message);
  audio.onended = audio.onerror = done;
  audio.currentTime = from * voice.seconds;
  try {
    await audio.play();
  } catch (error) {
    if (playing !== mine) return; // stopped before it began
    done();
    return `This sound could not be played here (${error.name}).`;
  }
  const tick = () => {
    if (playing !== mine) return;
    mine.part = Math.min(1, audio.currentTime / voice.seconds);
    draw(voice.id);
    requestAnimationFrame(tick);
  };
  tick();
}

// Plays a message and resolves when it is over or was stopped.
export async function playThrough(message) {
  await play(message);
  while (playing?.id === message.voice.id) await new Promise((done) => setTimeout(done, 150));
}

function icon(path) {
  const holder = el("span");
  holder.innerHTML = `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;
  return holder.firstChild;
}

// The player that goes inside a message bubble. `again` gets a missing sound and returns whether
// that worked.
export function voiceBubble(message, again) {
  const missing = isMissing(message);
  const note = el("span", "voice-note");
  note.role = "status";
  const tell = (text) => {
    note.textContent = text;
    note.hidden = !text;
  };
  tell("");
  const { voice, text } = message;
  const node = el("div", "voice");
  node.dataset.voice = voice.id;
  const button = el("button", "play");
  button.type = "button";
  button.append(icon("M8 5v14l11-7z"), icon("M7 5v14M17 5v14"));
  button.addEventListener("click", async () => {
    if (playing?.id === voice.id) return silence();
    const why = !missing && (await play(message));
    if (!missing && !why) return;
    if (message.role !== "assistant" || !text || !again || why?.includes("played")) return tell(why);
    button.disabled = true;
    tell("Getting the voice…");
    if (await again()) play(message);
  });
  const bars = el("span", "bars");
  for (const height of voice.bars.length ? voice.bars : Array(BARS).fill(3)) {
    const bar = el("i");
    bar.style.height = `${height * 11}%`;
    bars.append(bar);
  }
  if (!voice.builtIn) {
    bars.addEventListener("click", (event) => {
      const { left, width } = bars.getBoundingClientRect();
      play(message, Math.max(0, Math.min(0.99, (event.clientX - left) / width)));
    });
  }
  node.append(button, bars, el("span", "length", length(lasts(message))));
  if (text) {
    const words = el("p", "words", captions(text));
    words.hidden = !missing && !opened.has(voice.id);
    const toggle = el("button", "show-words", words.hidden ? "Show text" : "Hide text");
    toggle.type = "button";
    toggle.addEventListener("click", () => {
      words.hidden = !words.hidden;
      toggle.textContent = words.hidden ? "Show text" : "Hide text";
      if (words.hidden) opened.delete(voice.id);
      else opened.add(voice.id);
    });
    node.append(toggle, words);
  }
  if (missing) {
    const why = /fetch|network/i.test(voice.builtIn) ? "the connection was lost" : voice.builtIn.replace(/\.$/, ""); // the browser words it oddly
    tell(`Their voice is missing: ${why}. Tap play to try again.`);
  }
  node.append(note);
  const holder = el("div");
  holder.append(node);
  draw(voice.id, holder);
  return node;
}

// ---- Recording ----

export class Recording {
  // `onTick` gets the seconds so far and the loudness now, from 0 to 1.
  static async start(onTick, onFull) {
    silence();
    const self = new Recording();
    self.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    self.recorder = new MediaRecorder(self.mic, { mimeType: type, audioBitsPerSecond: 32000 });
    self.parts = [];
    self.recorder.ondataavailable = ({ data }) => self.parts.push(data);
    self.context = new AudioContext();
    const meter = self.context.createAnalyser();
    self.context.createMediaStreamSource(self.mic).connect(meter);
    const samples = new Float32Array(meter.fftSize);
    self.recorder.start();
    const began = Date.now();
    self.clock = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      const seconds = (Date.now() - began) / 1000;
      onTick(seconds, Math.min(1, Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length) * 6));
      if (seconds >= LONGEST) onFull();
    }, 100);
    return self;
  }

  // Stops the microphone. Returns the voice to put in a message, or null if it was too short.
  async finish() {
    const stopped = new Promise((done) => (this.recorder.onstop = done));
    this.recorder.stop();
    await stopped;
    this.release();
    const voice = await keep(new Blob(this.parts, { type: this.recorder.mimeType }));
    return voice.seconds < 0.6 ? null : voice;
  }

  cancel() {
    this.recorder.stop();
    this.release();
  }

  release() {
    clearInterval(this.clock);
    for (const track of this.mic.getTracks()) track.stop();
    this.context.close();
  }
}
