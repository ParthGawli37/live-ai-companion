// A live voice call: it listens, answers aloud a sentence at a time, and stops when interrupted.
import { chat, events } from "./app.js";
import { Marks } from "./bonds.js";
import { el } from "./format.js";
import { captions, spoken, takeSentences } from "./speech.js";
import { RATE, TurnDetector, wav } from "./vad.js";

const $ = (id) => document.getElementById(id);
const screen = $("call-screen");

let call = null;

// ---- Speaking ----

class Speaker {
  // `voices` holds the Fish Audio voice of each person, or null where there is none.
  constructor(voices, onProblem) {
    this.output = new AudioContext();
    this.voices = voices;
    this.order = Object.keys(voices);
    this.useFish = true;
    this.onProblem = onProblem;
  }

  // Returns something that can be played later, so the next sentence is ready in time.
  async prepare(text, by, signal) {
    if (this.useFish && this.voices[by]) {
      try {
        const response = await fetch("/api/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: spoken(text), personality: by }),
          signal,
        });
        if (!response.ok) throw new Error((await response.json()).reason);
        const sound = await this.output.decodeAudioData(await response.arrayBuffer());
        return () => this.playSound(sound, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        this.useFish = false;
        this.onProblem(`${error.message}. Using this computer's own voice.`);
      }
    }
    return () => this.playBuiltIn(captions(text), by, signal);
  }

  playSound(sound, signal) {
    return new Promise((resolve) => {
      const source = new AudioBufferSourceNode(this.output, { buffer: sound });
      source.connect(this.output.destination);
      source.onended = resolve;
      signal.addEventListener("abort", () => source.stop());
      source.start();
    });
  }

  playBuiltIn(text, by, signal) {
    return new Promise((resolve) => {
      if (!text || !window.speechSynthesis) return resolve();
      const line = new SpeechSynthesisUtterance(text);
      if (this.order.length > 1) this.disguise(line, this.order.indexOf(by));
      line.onend = line.onerror = resolve;
      signal.addEventListener("abort", () => {
        speechSynthesis.cancel();
        resolve();
      });
      speechSynthesis.speak(line);
    });
  }

  // The computer has few voices, so people in a group also differ in pitch.
  disguise(line, place) {
    const voices = speechSynthesis.getVoices();
    const language = (voices.find((v) => v.default)?.lang ?? navigator.language).slice(0, 2);
    const fitting = voices.filter((v) => v.localService && v.lang.startsWith(language));
    if (fitting.length) line.voice = fitting[place % fitting.length];
    line.pitch = [1, 0.75, 1.3, 0.9, 1.15, 0.6][place % 6];
  }

  pause() {
    this.output.suspend();
    window.speechSynthesis?.pause();
  }

  resume() {
    this.output.resume();
    window.speechSynthesis?.resume();
  }

  close() {
    window.speechSynthesis?.cancel();
    window.speechSynthesis?.resume();
    this.output.close();
  }
}

// ---- The call ----

const PICKED_UP =
  "(The call has just connected. Answer it with a short, natural hello, the way you would pick up the phone.)";

const GROUP_PICKED_UP =
  "(The group call has just connected. One or two of you say a short, natural hello, the way friends join a call.)";

// What friends on a call do when you stay silent: they go on without you, for a while.
const CARRY_ON =
  "(They are just listening. Carry on among yourselves for two to four short lines: answer what someone just said, or take it somewhere new.)";
const CARRY_ON_AFTER = 6000;
const CARRY_ON_TIMES = 2; // in a row, so a forgotten call does not use up the free limit

class Call {
  constructor(contact, members) {
    this.contact = contact;
    this.members = members;
    this.placed = Date.now();
    this.over = new AbortController();
    this.muted = false;
    this.talking = false; // the person is speaking right now
    this.working = 0; // turns still being written down
    this.turns = Promise.resolve();
    this.reply = null;
    this.carriedOn = 0;
    this.waiting = []; // sentences held back until the person has finished
  }

  async start() {
    // Asked for first, so the browser still counts the click that allows sound.
    this.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (this.over.signal.aborted) return this.releaseMic();
    const who = new URLSearchParams(this.members.map((p) => ["personality", p.id]));
    const response = await fetch(`/api/call?${who}`, {
      signal: this.over.signal,
    });
    if (!response.ok) throw new Error("Restart the companion to get calls working.");
    const setup = await response.json();
    if (!setup.listening) {
      throw new Error(
        "Calls need a free Groq key to hear you. Save it in Sentinel or the .env file, then restart.",
      );
    }
    this.speaker = new Speaker(setup.voices, note);
    note(setup.problem ? `${setup.problem}. Using this computer's own voice.` : "");
    // AudioContext may be created after the browser's initial user-gesture window.
    // Explicitly resume it, then play a real greeting before opening the microphone
    // pipeline. This prevents a connected call from appearing live but staying silent.
    await this.speaker.resume();
    if (this.over.signal.aborted) return;
    await this.greet();
    if (this.over.signal.aborted) return;
    this.detector = new TurnDetector({ pauseMs: setup.pause_ms });
    this.input = new AudioContext({ sampleRate: RATE });
    await this.input.audioWorklet.addModule("mic-worklet.js");
    if (this.over.signal.aborted) return;
    const node = new AudioWorkletNode(this.input, "mic", { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }) => this.hear(data);
    this.input.createMediaStreamSource(this.mic).connect(node);
    this.began = Date.now();
    this.clock = setInterval(() => this.tick(), 1000);
    this.tick();
    show("listening");
  }

  async greet() {
    const first = this.members[0];
    const name = first?.name ?? this.contact.name;
    const text = this.contact.members
      ? `Hey everyone, it's ${name}. Glad we're all here. How's everyone doing?`
      : `Hey, it's ${name}. Good to hear you. How are you doing?`;
    show("speaking", first?.id);
    $("call-them").textContent = text;
    const play = await this.speaker.prepare(text, first?.id ?? this.contact.id, this.over.signal);
    if (this.over.signal.aborted) return;
    await play();
    if (this.over.signal.aborted) return;
    chat.show("assistant", text, this.contact.id, this.contact.members && first?.id);
  }

  tick() {
    const seconds = Math.floor((Date.now() - this.began) / 1000);
    $("call-time").textContent =
      `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  hear(frame) {
    if (this.muted) return;
    const event = this.detector.hear(frame, Boolean(this.reply?.playing) && !this.talking);
    if (event?.type === "start") {
      // Only paused for now: if it was a cough, the companion carries on.
      this.talking = true;
      clearTimeout(this.lull);
      this.speaker.pause();
      show("listening");
    } else if (event) {
      this.talking = false;
      this.working += 1;
      show("thinking");
      this.turns = this.turns.then(() => this.write(event.samples));
    }
  }

  async write(samples) {
    let text = "";
    try {
      const response = await fetch("/api/listen", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wav(samples),
        signal: this.over.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.reason ?? "That could not be heard.");
      text = data.text;
    } catch (error) {
      if (this.over.signal.aborted) return;
      note(error instanceof TypeError ? "The companion is not running. Start it again." : error.message);
    }
    this.working -= 1;
    if (this.over.signal.aborted) return;
    if (text) {
      this.interrupt();
      this.carriedOn = 0;
      chat.show("user", text, this.contact.id);
      $("call-you").textContent = text;
      $("call-them").textContent = "";
      this.answer();
    } else if (!this.reply) {
      this.waitForMore();
    }
    this.carryOn();
  }

  carryOn() {
    if (this.talking || this.working) return;
    this.speaker.resume();
    for (const go of this.waiting.splice(0)) go();
    show(this.reply ? (this.reply.playing ? "speaking" : "thinking") : "listening", this.reply?.by);
  }

  interrupt() {
    this.reply?.stop.abort();
    if (this.reply) this.keep(this.reply, true);
    this.reply = null;
  }

  // Remembers only what was really said aloud, so the companion knows where it was cut off.
  keep(reply, cutOff) {
    if (reply.kept) return;
    reply.kept = true;
    const parts = []; // what each person said, in order
    for (const { by, text } of reply.said) {
      if (parts.length && parts.at(-1).by === by) parts.at(-1).text += ` ${text}`;
      else parts.push({ by, text });
    }
    if (cutOff && !reply.complete && parts.length) parts.at(-1).text += " …";
    for (const { by, text } of parts) {
      if (captions(text)) chat.show("assistant", captions(text), this.contact.id, this.contact.members && by);
    }
  }

  async answer(extra) {
    const reply = { stop: new AbortController(), said: [], playing: false, complete: false };
    this.reply = reply;
    const { signal } = reply.stop;
    let playing = Promise.resolve();
    let ready = Promise.resolve();
    let problem = "";
    const said = chat.newWords();
    const marks = new Marks(); // hidden lines, which are never spoken

    const turns = chat.turns();
    const say = (sentence) => {
      const turn = turns ? turns.take(sentence) : { by: this.members[0].id, text: sentence };
      if (!turn?.text) return;
      const { by, text } = turn;
      // One at a time keeps the order and stays gentle on the free limit.
      const clip = ready.then(() => this.speaker.prepare(text, by, signal));
      ready = clip.catch(() => {});
      playing = playing.then(async () => {
        const play = await clip;
        while (this.talking || this.working) await new Promise((go) => this.waiting.push(go));
        if (signal.aborted) return;
        reply.playing = true;
        if (reply.by !== by) $("call-them").textContent = "";
        reply.by = by;
        reply.said.push(turn);
        $("call-them").textContent += ` ${captions(text)}`;
        this.carryOn();
        await play();
      });
      playing.catch(() => {});
    };

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: extra ? [...chat.history(), extra] : chat.history(),
          route: chat.route(),
          ...chat.answering(),
          call: true,
        }),
        signal,
      });
      if (!response.ok) throw new Error(`No answer came back (${response.status}).`);
      let text = "";
      for await (const event of events(response)) {
        if (event.type === "token") {
          const [sentences, rest] = takeSentences(text + marks.push(event.text));
          text = rest;
          sentences.forEach(say);
        } else if (event.type === "error") {
          problem = event.message;
        }
      }
      takeSentences(text + marks.rest(), true)[0].forEach(say);
      await playing;
      reply.complete = true;
    } catch (error) {
      if (!signal.aborted) problem = error.message;
    }
    if (signal.aborted) return;
    if (problem) note(problem);
    this.keep(reply, false);
    if (!extra && !problem) chat.settle(this.contact.id, marks.found, new Set(reply.said.map((turn) => turn.by)), said);
    this.reply = null;
    this.carryOn();
    if (!problem) this.waitForMore();
  }

  // In a group the others go on talking if nobody says anything.
  waitForMore() {
    clearTimeout(this.lull);
    if (this.members.length < 2 || this.carriedOn >= CARRY_ON_TIMES) return;
    this.lull = setTimeout(() => {
      if (this.over.signal.aborted || this.reply) return;
      if (this.talking || this.working) return this.waitForMore();
      this.carriedOn += 1;
      this.answer({ role: "user", content: CARRY_ON });
    }, CARRY_ON_AFTER);
  }

  mute() {
    this.muted = !this.muted;
    for (const track of this.mic.getTracks()) track.enabled = !this.muted;
    this.detector?.reset();
    if (this.talking) {
      this.talking = false;
      this.carryOn();
    }
    return this.muted;
  }

  releaseMic() {
    for (const track of this.mic?.getTracks() ?? []) track.stop();
  }

  end() {
    this.over.abort();
    clearTimeout(this.lull);
    this.interrupt();
    chat.called(this.contact.id, this.placed, this.began ? Date.now() - this.began : 0);
    clearInterval(this.clock);
    this.releaseMic();
    this.input?.close();
    this.speaker?.close();
  }
}

// ---- The screen ----

const STATES = {
  calling: "Calling…",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking. Talk to interrupt",
};

function show(state, by) {
  screen.dataset.state = state;
  $("call-state").textContent = STATES[state];
  for (const tile of $("call-group").children) {
    const speaking = state === "speaking" && tile.dataset.person === by;
    tile.classList.toggle("speaking", speaking);
    if (speaking) tile.scrollIntoView({ block: "nearest" });
    if (speaking) $("call-state").textContent = `${tile.querySelector(".name").textContent} is speaking. Talk to interrupt`;
  }
}

function tile(person) {
  const node = el("li");
  node.dataset.person = person.id;
  const picture = el("span", "avatar");
  picture.setAttribute("aria-hidden", "true");
  chat.portrait(picture, person);
  node.append(picture, el("span", "name", person.name));
  return node;
}

function note(text) {
  $("call-note").textContent = text;
}

function setMuted(muted) {
  $("call-mute").setAttribute("aria-pressed", String(muted));
  $("call-mute").ariaLabel = $("call-mute").title = muted ? "Unmute" : "Mute";
}

$("call").addEventListener("click", async () => {
  const contact = chat.contact();
  const members = chat.members();
  if (!members.length || call) return;
  chat.hush();
  screen.classList.toggle("group", Boolean(contact.members));
  $("call-group").replaceChildren(...(contact.members ? members.map(tile) : []));
  if (!contact.members) chat.portrait($("call-face"), contact);
  $("call-name").textContent = contact.name;
  $("call-group").classList.toggle("many", members.length > 6);
  $("call-about").textContent = contact.members ? `AI group: ${members.length} people and you` : $("status").textContent;
  for (const id of ["call-time", "call-you", "call-them"]) $(id).textContent = "";
  note("");
  setMuted(false);
  show("calling");
  screen.showModal();
  if (chat.isLocal()) {
    // Choosing this computer is a promise that nothing is sent out, and calls cannot keep it.
    note("Calls use Groq and Fish Audio online. To call, choose another option than This computer in Settings, under Replies.");
    $("call-state").textContent = "Not connected";
    return;
  }
  const mine = new Call(contact, members);
  call = mine;
  try {
    await mine.start();
  } catch (error) {
    if (call !== mine) return;
    mine.end();
    call = null;
    $("call-state").textContent = "Not connected";
    note(
      { NotAllowedError: "Allow the microphone for this page, then call again.",
        NotFoundError: "No microphone was found." }[error.name] ?? error.message,
    );
  }
});

$("call-mute").addEventListener("click", () => {
  if (call?.detector) setMuted(call.mute());
});

$("call-end").addEventListener("click", () => screen.close());

// Also runs when the call is closed with Esc.
screen.addEventListener("close", () => {
  call?.end();
  call = null;
});
