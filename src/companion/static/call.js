// A live voice call: it listens, answers aloud a sentence at a time, and stops when interrupted.
import * as inApp from "./in-app.js";
import { chat, events } from "./app.js";
import { Marks } from "./bonds.js";
import { DEVICE, el } from "./format.js";
import { captions, edges, getSpeech, naturalSeconds, playSpeed, soFar, spoken, takeSentences } from "./speech.js";
import { RATE, TurnDetector, wav } from "./vad.js";

const $ = (id) => document.getElementById(id);
const screen = $("call-screen");

let call = null;

// ---- Speaking ----

// People stop for a moment between sentences, and longer before someone else takes over.
const PAUSE_MS = 400;
const TURN_MS = 700;
const BUILT_IN_SPEED = 0.85; // computer voices are in a hurry

const REST_MS = 8000;
const NO_SOUND_MS = 5000;
const NO_SOUND = "No sound is coming out. Check which speaker or headphones your computer uses.";

// Made in the click that starts the call, because browsers only trust sound that begins there.
class Speaker {
  constructor(onProblem) {
    this.onProblem = onProblem;
    this.restUntil = 0; // after a failure, when to try Fish Audio again
    this.voices = {};
    this.paused = false;
    this.pace = {}; // how fast each person has talked so far
    this.quietEnd = 0; // seconds of silence at the end of the last sound
    // The same kind of player as voice messages have. A moment of silence unlocks it for the call.
    this.player = new Audio(URL.createObjectURL(new Blob([wav(new Float32Array(1600))], { type: "audio/wav" })));
    this.player.play().catch(() => {});
    // Sound too quiet to hear keeps headphones awake, so they don't miss the first words.
    this.output = new AudioContext();
    const hum = new ConstantSourceNode(this.output, { offset: 0.00001 });
    hum.connect(this.output.destination);
    hum.start();
  }

  // `voices` holds the Fish Audio voice of each person, or null where there is none.
  // With `lasting` those without one won't get one during this call.
  setVoices(voices, lasting) {
    this.voices = voices;
    this.lasting = lasting;
    this.order = Object.keys(voices);
  }

  // Returns something that can be played later, so the next sentence is ready in time. It is given
  // a function that gets how much has been heard so far, from 0 when the sound starts to 1.
  async prepare(text, by, signal) {
    if (Date.now() >= this.restUntil && (this.voices[by] || !this.lasting)) {
      try {
        const { blob: sound, pace: own } = await getSpeech(spoken(text), by, { signal, waits: [500], limit: 15_000 });
        const pace = await this.measure(sound, text, by, own);
        if (this.failed) this.onProblem("");
        this.failed = false;
        return async (heard) => {
          try {
            await this.playSound(sound, pace, signal, heard);
          } catch {
            if (signal.aborted) return;
            this.fall(new Error("The voice could not be played"));
            await this.playBuiltIn(captions(text), by, signal, heard);
          }
        };
      } catch (error) {
        if (signal.aborted) throw error;
        this.fall(error);
      }
    }
    return (heard) => this.playBuiltIn(captions(text), by, signal, heard);
  }

  // This sentence gets the computer's voice. The next ones try to have their own again soon.
  fall(error) {
    this.failed = true;
    this.restUntil = error.lasting ? Infinity : Date.now() + REST_MS;
    this.onProblem(`${error.message}. Using this ${DEVICE}'s own voice.`);
  }

  // The speed this sentence needs to come out as fast as a person talks. It goes by everything they
  // said in this call, so they don't change speed from one sentence to the next.
  async measure(sound, text, by, own) {
    let from, to, whole;
    try {
      const buffer = await this.output.decodeAudioData(await sound.arrayBuffer());
      [from, to] = edges(buffer.getChannelData(0), buffer.sampleRate);
      whole = buffer.duration;
    } catch {
      return { speed: 1, quietEnd: 0 }; // playing it says what is wrong
    }
    const sum = (this.pace[by] ??= { seconds: 1.3, natural: 1.5 }); // a guess that soon counts for little
    sum.seconds += to - from;
    sum.natural += naturalSeconds(text, own);
    const speed = playSpeed(sum.seconds, sum.natural);
    return { speed, quietEnd: (whole - to) / speed };
  }

  async playSound(sound, { speed, quietEnd }, signal, heard) {
    this.quietEnd = quietEnd;
    if (!this.refused) {
      if (await this.playFile(sound, speed, signal, heard)) return;
      // Some strict browsers still allow the other way, but it can't slow down without a deeper voice.
      this.refused = true;
    }
    await this.playDecoded(sound, signal, heard);
  }

  // Returns false if the browser does not let this kind of player start.
  async playFile(sound, speed, signal, heard) {
    const { player } = this;
    const url = URL.createObjectURL(sound);
    const done = new AbortController();
    const go = async () => {
      try {
        await player.play();
        return true;
      } catch (error) {
        return error.name !== "NotAllowedError"; // pausing also ends up here
      }
    };
    try {
      return await new Promise((resolve) => {
        const on = (type, act) => player.addEventListener(type, act, { signal: done.signal });
        player.src = url;
        player.preservesPitch = true;
        player.defaultPlaybackRate = player.playbackRate = speed;
        on("ended", () => {
          heard(1);
          resolve(true);
        });
        on("error", () => resolve(false));
        signal.addEventListener("abort", () => resolve(true), { signal: done.signal });
        this.go = () => go().then((allowed) => allowed || resolve(false));
        this.halt = () => player.pause();
        this.follow(done.signal, () => player.currentTime / (player.duration || Infinity), heard, resolve);
        if (!this.paused) this.go();
      });
    } finally {
      this.go = this.halt = null;
      done.abort();
      player.pause();
      URL.revokeObjectURL(url);
    }
  }

  async playDecoded(sound, signal, heard) {
    const { output } = this;
    const buffer = await output.decodeAudioData(await sound.arrayBuffer());
    if (signal.aborted) return;
    const source = new AudioBufferSourceNode(output, { buffer });
    const done = new AbortController();
    source.connect(output.destination);
    await new Promise((resolve) => {
      source.onended = () => {
        if (!signal.aborted) heard(1);
        resolve();
      };
      signal.addEventListener("abort", () => source.stop(), { signal: done.signal });
      this.go = () => output.resume();
      this.halt = () => output.suspend();
      const from = output.currentTime;
      source.start();
      this.follow(done.signal, () => (output.currentTime - from - (output.outputLatency || 0)) / buffer.duration, heard, resolve);
      if (this.paused) this.halt();
      else this.go();
      const click = () => !this.paused && this.go?.();
      screen.addEventListener("click", click, { signal: done.signal });
      setTimeout(() => {
        if (done.signal.aborted || this.paused || output.state === "running") return;
        this.onProblem("Your browser is holding the sound back. Click anywhere here to hear them.");
        this.blocked = true;
      }, 700);
    });
    done.abort();
    if (this.blocked) this.onProblem("");
    this.go = this.halt = null;
    this.blocked = false;
  }

  // Reports how much has been heard, but only once the sound really moves on.
  follow(stop, part, heard, giveUp) {
    let still = 0;
    const timer = setInterval(() => {
      const now = part();
      if (now > 0) return heard(Math.min(1, now));
      still = this.paused || this.blocked ? 0 : still + 50;
      if (still < NO_SOUND_MS) return;
      heard(1); // reading it is better than nothing
      this.onProblem(NO_SOUND);
      giveUp(true);
    }, 50);
    stop.addEventListener("abort", () => clearInterval(timer));
  }

  playBuiltIn(text, by, signal, heard) {
    return new Promise((resolve) => {
      if (!text) return resolve();
      const mute = () => {
        clearTimeout(late);
        heard(1);
        this.onProblem(`The voice of this ${DEVICE} is not working, so you can only read them.`);
        resolve();
      };
      let late;
      if (!window.speechSynthesis) return mute();
      const line = new SpeechSynthesisUtterance(text);
      line.rate = BUILT_IN_SPEED;
      this.quietEnd = 0;
      if (this.order.length > 1) this.disguise(line, this.order.indexOf(by));
      let started = 0;
      let timer;
      const finish = () => {
        clearInterval(timer);
        clearTimeout(late);
        resolve();
      };
      line.onstart = () => {
        clearTimeout(late);
        started = Date.now();
        // Not every voice tells which word it is at, so this goes by the usual speed.
        timer = setInterval(() => heard(Math.min(1, (Date.now() - started) / (text.length * 65) * BUILT_IN_SPEED)), 50);
      };
      line.onend = () => {
        if (!signal.aborted) heard(1);
        finish();
      };
      line.onerror = () => {
        finish();
        if (!started && !signal.aborted) mute();
      };
      late = setTimeout(() => {
        if (this.paused || signal.aborted) return;
        line.onstart = line.onerror = line.onend = null;
        speechSynthesis.cancel();
        mute();
      }, NO_SOUND_MS);
      signal.addEventListener("abort", () => {
        speechSynthesis.cancel();
        finish();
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
    this.paused = true;
    this.halt?.();
    window.speechSynthesis?.pause();
  }

  resume() {
    const { paused } = this;
    this.paused = false;
    if (paused) this.go?.();
    window.speechSynthesis?.resume();
  }

  close() {
    window.speechSynthesis?.cancel();
    window.speechSynthesis?.resume();
    this.player.pause();
    this.output.close();
  }
}

// ---- The call ----

// They speak first. Sounds in the room can't hold that back: for this long after the first word, or
// until they are done, the microphone only gets used to the background.
const OPENING_MS = 12000;
// Bluetooth headphones are silent for a moment while they switch to using their microphone.
const SWITCHING_MS = 1500;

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
    this.speaker = new Speaker(note);
    // Asked for first, so the browser still counts the click that allows sound.
    this.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (this.over.signal.aborted) return this.releaseMic();
    this.settled = new Promise((go) => setTimeout(go, SWITCHING_MS));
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
    this.speaker.setVoices(setup.voices, setup.lasting);
    note(setup.problem ? `${setup.problem}. Using this ${DEVICE}'s own voice.` : "");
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
    this.opening = true;
    this.answer({ nudge: "call" }).finally(() => (this.opening = false));
  }

  tick() {
    const seconds = Math.floor((Date.now() - this.began) / 1000);
    $("call-time").textContent =
      `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  hear(frame) {
    if (this.muted) return;
    const event = this.detector.hear(frame, Boolean(this.reply?.playing) && !this.talking);
    if (this.opening) {
      if (event) this.detector.reset();
      return;
    }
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

  // `extra` is what to tell them when it is not the person who spoke: a `nudge` the server knows,
  // or a message.
  async answer(extra) {
    const reply = { stop: new AbortController(), said: [], playing: false, complete: false };
    this.reply = reply;
    const { signal } = reply.stop;
    let playing = Promise.resolve();
    let ready = Promise.resolve();
    let problem = "";
    let clips = 0;
    let last = null; // who spoke last, and when they were done
    const said = chat.newWords();
    const marks = new Marks(); // hidden lines, which are never spoken

    const turns = chat.turns();
    const say = (sentence) => {
      const turn = turns ? turns.take(sentence) : { by: this.members[0].id, text: sentence };
      if (!turn?.text) return;
      const { by, text } = turn;
      // One at a time keeps the order and stays gentle on the free limit.
      clips += 1;
      const clip = ready.then(() => this.speaker.prepare(text, by, signal));
      ready = clip.catch(() => {});
      playing = playing.then(async () => {
        const play = await clip;
        await this.settled;
        if (last) {
          const pause = (last.by === by ? PAUSE_MS : TURN_MS) - this.speaker.quietEnd * 1000;
          const wait = pause - (Date.now() - last.at);
          if (wait > 0) await new Promise((go) => setTimeout(go, wait));
        }
        while (this.talking || this.working) await new Promise((go) => this.waiting.push(go));
        if (signal.aborted) return;
        // The words appear with the voice, so nothing is shown before it can be heard.
        let before = null;
        await play((part) => {
          if (signal.aborted) return;
          if (before === null) {
            if (this.opening && !reply.playing) setTimeout(() => (this.opening = false), OPENING_MS);
            reply.playing = true;
            before = reply.by === by ? `${$("call-them").textContent} ` : "";
            reply.by = by;
            reply.said.push(turn);
            this.carryOn();
          }
          $("call-them").textContent = before + soFar(captions(text), part);
        });
        last = { by, at: Date.now() };
      });
      playing.catch(() => {});
    };

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: extra?.content ? [...chat.history(), extra] : chat.history(),
          nudge: extra?.nudge,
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
      if (extra?.nudge && !clips) say(`${turns ? `${this.members[0].name}: ` : ""}Hey, it's ${this.members[0].name}. Good to hear you. How are you doing?`);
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
  speaking: "Speaking",
};

function show(state, by) {
  screen.dataset.state = state;
  const hint = call?.opening ? "" : ". Talk to interrupt";
  $("call-state").textContent = STATES[state] + (state === "speaking" ? hint : "");
  for (const tile of $("call-group").children) {
    const speaking = state === "speaking" && tile.dataset.person === by;
    tile.classList.toggle("speaking", speaking);
    if (speaking) tile.scrollIntoView({ block: "nearest" });
    if (speaking) $("call-state").textContent = `${tile.querySelector(".name").textContent} is speaking${hint}`;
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
  stayAwake();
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

// A phone that turns its screen off would stop the call.
let awake = null;
async function stayAwake() {
  if (!screen.open || document.hidden) return;
  inApp.stayAwake(true);
  awake = await navigator.wakeLock?.request("screen").catch(() => null);
  if (!screen.open) awake?.release();
}
document.addEventListener("visibilitychange", stayAwake); // the browser lets go when you look away

// Also runs when the call is closed with Esc.
screen.addEventListener("close", () => {
  inApp.stayAwake(false);
  awake?.release();
  call?.end();
  call = null;
});
