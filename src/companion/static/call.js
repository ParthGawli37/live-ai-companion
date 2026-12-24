// A live voice call: it listens, answers aloud a sentence at a time, and stops when interrupted.
import { chat, events } from "./app.js";
import { captions, spoken, takeSentences } from "./speech.js";
import { RATE, TurnDetector, wav } from "./vad.js";

const $ = (id) => document.getElementById(id);
const screen = $("call-screen");

let call = null;

// ---- Speaking ----

class Speaker {
  constructor(personality, useFish, onProblem) {
    this.output = new AudioContext();
    this.personality = personality;
    this.useFish = useFish;
    this.onProblem = onProblem;
  }

  // Returns something that can be played later, so the next sentence is ready in time.
  async prepare(text, signal) {
    if (this.useFish) {
      try {
        const response = await fetch("/api/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: spoken(text), personality: this.personality }),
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
    return () => this.playBuiltIn(captions(text), signal);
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

  playBuiltIn(text, signal) {
    return new Promise((resolve) => {
      if (!text || !window.speechSynthesis) return resolve();
      const line = new SpeechSynthesisUtterance(text);
      line.onend = line.onerror = resolve;
      signal.addEventListener("abort", () => {
        speechSynthesis.cancel();
        resolve();
      });
      speechSynthesis.speak(line);
    });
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

class Call {
  constructor(person) {
    this.person = person;
    this.over = new AbortController();
    this.muted = false;
    this.talking = false; // the person is speaking right now
    this.working = 0; // turns still being written down
    this.turns = Promise.resolve();
    this.reply = null;
    this.waiting = []; // sentences held back until the person has finished
  }

  async start() {
    // Asked for first, so the browser still counts the click that allows sound.
    this.mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (this.over.signal.aborted) return this.releaseMic();
    const response = await fetch(`/api/call?personality=${encodeURIComponent(this.person.id)}`, {
      signal: this.over.signal,
    });
    if (!response.ok) throw new Error("Restart the companion to get calls working.");
    const setup = await response.json();
    if (!setup.listening) {
      throw new Error(
        "Calls need a free Groq key to hear you. Save it in Sentinel or the .env file, then restart.",
      );
    }
    this.speaker = new Speaker(this.person.id, setup.voice !== null, note);
    note(setup.problem ? `${setup.problem}. Using this computer's own voice.` : "");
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
    this.answer({ role: "user", content: PICKED_UP });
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
      chat.show("user", text, this.person.id);
      $("call-you").textContent = text;
      $("call-them").textContent = "";
      this.answer();
    }
    this.carryOn();
  }

  carryOn() {
    if (this.talking || this.working) return;
    this.speaker.resume();
    for (const go of this.waiting.splice(0)) go();
    show(this.reply ? (this.reply.playing ? "speaking" : "thinking") : "listening");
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
    const text = captions(reply.said.join(" "));
    if (text) chat.show("assistant", cutOff && !reply.complete ? `${text} …` : text, this.person.id);
  }

  async answer(extra) {
    const reply = { stop: new AbortController(), said: [], playing: false, complete: false };
    this.reply = reply;
    const { signal } = reply.stop;
    let playing = Promise.resolve();
    let ready = Promise.resolve();
    let problem = "";

    const say = (sentence) => {
      // One at a time keeps the order and stays gentle on the free limit.
      const clip = ready.then(() => this.speaker.prepare(sentence, signal));
      ready = clip.catch(() => {});
      playing = playing.then(async () => {
        const play = await clip;
        while (this.talking || this.working) await new Promise((go) => this.waiting.push(go));
        if (signal.aborted) return;
        reply.playing = true;
        reply.said.push(sentence);
        $("call-them").textContent = captions(reply.said.join(" "));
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
          personality: this.person.id,
          call: true,
        }),
        signal,
      });
      if (!response.ok) throw new Error(`No answer came back (${response.status}).`);
      let text = "";
      for await (const event of events(response)) {
        if (event.type === "token") {
          const [sentences, rest] = takeSentences(text + event.text);
          text = rest;
          sentences.forEach(say);
        } else if (event.type === "error") {
          problem = event.message;
        }
      }
      takeSentences(text, true)[0].forEach(say);
      await playing;
      reply.complete = true;
    } catch (error) {
      if (!signal.aborted) problem = error.message;
    }
    if (signal.aborted) return;
    if (problem) note(problem);
    this.keep(reply, false);
    this.reply = null;
    this.carryOn();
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
    this.interrupt();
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

function show(state) {
  screen.dataset.state = state;
  $("call-state").textContent = STATES[state];
}

function note(text) {
  $("call-note").textContent = text;
}

function setMuted(muted) {
  $("call-mute").setAttribute("aria-pressed", String(muted));
  $("call-mute").textContent = muted ? "Unmute" : "Mute";
}

$("call").addEventListener("click", async () => {
  const person = chat.person();
  if (!person || call) return;
  chat.hush();
  $("call-face").textContent = person.name[0];
  $("call-face").style.setProperty("--hue", $("avatar").style.getPropertyValue("--hue"));
  $("call-name").textContent = person.name;
  $("call-about").textContent = $("status").textContent;
  for (const id of ["call-time", "call-you", "call-them"]) $(id).textContent = "";
  note("");
  setMuted(false);
  show("calling");
  screen.showModal();
  if (chat.isLocal()) {
    // Choosing this computer is a promise that nothing is sent out, and calls cannot keep it.
    note("Calls use Groq and Fish Audio online. Choose another option than This computer to call.");
    $("call-state").textContent = "Not connected";
    return;
  }
  const mine = new Call(person);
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
