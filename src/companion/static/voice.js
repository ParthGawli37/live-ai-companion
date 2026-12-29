// Voice messages: recording, saving, drawing and playing them.
//
// A voice message is a normal message with `voice: { id, seconds, bars }` added. Its `text` is what
// was said. The sound itself is kept in the browser's IndexedDB under `id`, because it is too big
// for the storage the chats use. `voice.builtIn` marks one that this computer's own voice reads
// out when it is played, because Fish Audio could not make it.
import { el, plain } from "./format.js";
import { captions, spoken } from "./speech.js";

const BARS = 36;
const LONGEST = 5 * 60; // seconds

// ---- Text ----

// What a line says if it is marked as a voice message, or null if it is not.
export function takeVoice(line) {
  const match = line.match(/^\[voice\]:?\s*(.*)$/is);
  return match && match[1];
}

// The message as the model reads it.
export const forModel = ({ text, voice }) =>
  voice ? `[voice] ${text || "(You could not make out the words.)"}` : text;

export const preview = ({ text, voice, deleted }) =>
  deleted ? "You deleted this message" : voice ? `🎤 Voice message (${length(voice.seconds)})` : plain(text);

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

let opening;

function sounds(mode, act) {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("voice", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("sounds");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening.then(
    (db) =>
      new Promise((resolve, reject) => {
        const change = db.transaction("sounds", mode);
        const request = act(change.objectStore("sounds"));
        change.oncomplete = () => resolve(request?.result);
        change.onerror = change.onabort = () => reject(change.error);
      }),
  );
}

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
}

// Every sound this browser has, as [id, blob].
export async function savedSounds() {
  const ids = await sounds("readonly", (store) => store.getAllKeys());
  return Promise.all(ids.map(async (id) => [id, await sounds("readonly", (store) => store.get(id))]));
}

// A sound by its id, also when it was made on another device.
async function soundOf(id) {
  const blob = await sounds("readonly", (store) => store.get(id));
  if (blob || !online()) return blob;
  const response = await fetch(`/api/sounds/${id}`);
  if (!response.ok) return null;
  const found = await response.blob();
  await sounds("readwrite", (store) => store.put(found, id)).catch(() => {});
  return found;
}

async function keep(blob) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const sound = await context.decodeAudioData(await blob.arrayBuffer());
  const id = crypto.randomUUID();
  await sounds("readwrite", (store) => store.put(blob, id));
  if (online()) {
    setUnsent([...unsent(), id]);
    share(id, blob).catch(() => {}); // tried again when the app opens or the signal is back
  }
  return { id, seconds: sound.duration, bars: loudnessBars(sound.getChannelData(0)) };
}

// Deletes the sound of messages that are gone. Takes every message that still exists.
export async function forget(messages) {
  const used = new Set(messages.map((m) => m.voice?.id));
  const saved = await sounds("readonly", (store) => store.getAllKeys());
  const old = saved.filter((id) => !used.has(id));
  if (old.length) await sounds("readwrite", (store) => void old.forEach((id) => store.delete(id)));
  if (online()) await Promise.all(old.map((id) => fetch(`/api/sounds/${id}`, { method: "DELETE" })));
}

// ---- Making and hearing ----

// Has a personality say something. Falls back to this computer's voice, so it always works.
export async function makeVoice(text, personality, signal) {
  try {
    const response = await fetch("/api/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: spoken(text).slice(0, 2000), personality }),
      signal,
    });
    if (!response.ok) throw new Error((await response.json()).reason);
    return await keep(await response.blob());
  } catch (error) {
    if (signal?.aborted) throw error;
    const seconds = Math.max(1, captions(text).split(" ").length / 2.6);
    return { id: crypto.randomUUID(), seconds, bars: [], builtIn: error.message };
  }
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

async function play({ text, role, voice }, from = 0) {
  silence();
  const mine = (playing = { id: voice.id, part: from, stop() {} });
  draw(voice.id);
  const done = () => playing === mine && silence();
  const blob = voice.builtIn ? null : await soundOf(voice.id).catch(() => null);
  if (playing !== mine) return;
  if (blob) {
    const url = URL.createObjectURL(blob);
    mine.stop = () => {
      audio.pause();
      URL.revokeObjectURL(url);
    };
    audio.src = url;
    audio.onended = audio.onerror = done;
    audio.currentTime = from * voice.seconds;
    audio.play().catch(done);
  } else if (role === "assistant" && window.speechSynthesis) {
    const line = new SpeechSynthesisUtterance(captions(text));
    line.onend = line.onerror = done;
    mine.stop = () => speechSynthesis.cancel();
    speechSynthesis.speak(line);
  } else {
    return done();
  }
  const began = performance.now();
  const tick = () => {
    if (playing !== mine) return;
    const seconds = blob ? audio.currentTime : (performance.now() - began) / 1000;
    mine.part = Math.min(1, seconds / voice.seconds);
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

// The player that goes inside a message bubble.
export function voiceBubble(message) {
  const { voice, text } = message;
  const node = el("div", "voice");
  node.dataset.voice = voice.id;
  const button = el("button", "play");
  button.type = "button";
  button.append(icon("M8 5v14l11-7z"), icon("M7 5v14M17 5v14"));
  button.addEventListener("click", () => (playing?.id === voice.id ? silence() : play(message)));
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
  node.append(button, bars, el("span", "length", length(voice.seconds)));
  if (text) {
    const words = el("p", "words", captions(text));
    words.hidden = !opened.has(voice.id);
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
  if (voice.builtIn) {
    const label = el("span", "computer-voice", "Computer voice");
    label.title = voice.builtIn;
    node.append(label);
  }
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
