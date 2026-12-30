// Inside the Android app (see android/), which shows this page without Chrome around it. Android gives
// such a page no voice of its own, lets the screen go dark and cannot save, open or share files, so the
// app does that. Bridge.java is the other half.
const app = globalThis.TalkVerseApp;

class Line {
  constructor(text) {
    Object.assign(this, { text, pitch: 1, voice: null, onstart: null, onend: null, onerror: null });
  }
}

// One line at a time, like the callers use it. Android can only stop, so a pause remembers the word it
// was at and goes on from there. Every start has its own number: news about an earlier one is ignored.
class Voice {
  number = 0;
  line = null;
  paused = false;

  speak(line) {
    Object.assign(this, { line, from: 0, at: 0, started: false });
    if (!this.paused) this.go();
  }

  go() {
    this.from = this.at;
    app.speak((this.number += 1), this.line.text.slice(this.from), this.line.pitch);
  }

  cancel() {
    this.line = null;
    this.number += 1;
    app.hush();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.number += 1;
    app.hush();
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    if (this.line) this.go();
  }

  getVoices() {
    return [];
  }

  // Bridge.java calls this: start, word (with its place in the text), end or error.
  news(number, what, place) {
    const { line } = this;
    if (number !== this.number || !line) return;
    if (what === "word") {
      this.at = this.from + place;
    } else if (what === "start") {
      if (!this.started) line.onstart?.({ type: what });
      this.started = true;
    } else {
      this.line = null;
      line[`on${what}`]?.({ type: what });
    }
  }
}

// ---- Files ----

const PART = 768 * 1024; // a multiple of 3, so that the parts of the text join up

async function hand(blob, name) {
  if (!app.fileStart(name)) return false;
  for (let at = 0; at < blob.size; at += PART) {
    const address = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob.slice(at, at + PART));
    });
    if (!app.filePart(address.slice(address.indexOf(",") + 1))) return false;
  }
  return true;
}

// One at a time, because the app takes in one file at a time.
let before = Promise.resolve();
const oneByOne = (act) => (before = before.catch(() => {}).then(act));

const typeOf = (blob) => blob.type.split(";")[0] || "application/octet-stream";
const save = (address, name) =>
  oneByOne(async () => {
    const blob = await (await fetch(address)).blob();
    await hand(blob, name);
    app.fileSave(typeOf(blob));
  });
const show = (address) =>
  oneByOne(async () => {
    const blob = await (await fetch(address)).blob();
    const type = typeOf(blob);
    if (await hand(blob, type === "application/pdf" ? "Document.pdf" : "Document")) app.fileOpen(type);
  });

function takeOverFiles() {
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[download]");
    if (!link?.href.startsWith("blob:")) return;
    event.preventDefault();
    save(link.href, link.download || "file");
  });

  // The app has one page. A new one with a file in it opens in the phone's own app for such files.
  globalThis.open = (address) => {
    const go = (to) => (String(to).startsWith("blob:") ? show(to) : (location.href = to));
    if (address) go(address);
    return { set location(to) { go(to); }, close() {} };
  };

  navigator.canShare = (what) => what?.files?.length === 1;
  navigator.share = ({ files, text = "" }) =>
    oneByOne(async () => {
      if (!(await hand(files[0], files[0].name))) throw new Error("No room");
      app.fileShare(typeOf(files[0]), text);
    });
}

// ---- Notifications ----

const notes = new Map(); // number → the notification, until it is tapped
let answered = () => {};

// The face of who wrote, small and round, as the letters Bridge.java reads. Empty when it has none.
async function face(address) {
  if (!address) return "";
  try {
    const image = await createImageBitmap(await (await fetch(address)).blob());
    const canvas = Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
    const [context, side] = [canvas.getContext("2d"), Math.min(image.width, image.height)];
    context.arc(64, 64, 64, 0, 7);
    context.clip();
    context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128);
    return canvas.toDataURL("image/png").split(",")[1];
  } catch {
    return "";
  }
}

// Works like the Notification of a browser, as far as settings.js uses it.
class Note extends EventTarget {
  static get permission() {
    return app.mayNotify() ? "granted" : "default";
  }

  static requestPermission() {
    return new Promise((resolve) => {
      answered = () => resolve(Note.permission);
      app.askNotify();
    });
  }

  // `tag` is who it is about: a newer message of theirs takes the place of the last.
  constructor(title, { body = "", icon = "", tag = title } = {}) {
    super();
    this.number = [...tag].reduce((sum, letter) => (Math.imul(sum, 31) + letter.codePointAt(0)) | 0, 7);
    notes.set(this.number, this);
    face(icon).then((picture) => notes.get(this.number) === this && document.hidden && app.notify(this.number, title, body, picture));
  }

  close() {
    if (notes.get(this.number) !== this) return;
    notes.delete(this.number);
    app.unnotify(this.number);
  }
}

if (app) {
  document.documentElement.dataset.app = "yes";

  if (!globalThis.speechSynthesis) {
    const voice = new Voice();
    globalThis.SpeechSynthesisUtterance = Line;
    globalThis.speechSynthesis = voice;
    globalThis.phoneVoice = (...news) => voice.news(...news);
  }
  if (app.fileStart) takeOverFiles();

  if (app.notify) {
    globalThis.Notification = Note;
    globalThis.phoneAllowed = () => answered();
    globalThis.phoneTapped = (number) => notes.get(number)?.dispatchEvent(new Event("click"));
  }

  const dark = matchMedia("(prefers-color-scheme: dark)");
  const look = () => {
    const chosen = document.documentElement.style.colorScheme; // "light dark" follows the phone
    app.look(chosen === "dark" || (chosen !== "light" && dark.matches));
  };
  look();
  dark.addEventListener("change", look);
  new MutationObserver(look).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });

  document.getElementById("app-address")?.addEventListener("click", () => app.changeAddress());
}

export const stayAwake = (on) => app?.stayAwake(on);
