import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

// The Android app's half (Bridge.java), and just enough of a page.
let asked = [];
let clicked;
globalThis.TalkVerseApp = {
  speak: (number, text) => asked.push([number, text]),
  hush: () => asked.push("hush"),
  look: (dark) => asked.push(["look", dark]),
  fileStart: (name) => asked.push(["file", name]) > 0,
  filePart: (part) => asked.push(["part", part]) > 0,
  fileSave: (type) => asked.push(["save", type]),
  fileOpen: (type) => asked.push(["open", type]),
  fileShare: (type, text) => asked.push(["share", type, text]),
};
globalThis.document = { documentElement: { dataset: {}, style: { colorScheme: "light dark" } }, getElementById: () => null, addEventListener: (_, act) => (clicked = act) };
globalThis.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((all) => {
      this.result = `data:;base64,${Buffer.from(all).toString("base64")}`;
      this.onload();
    });
  }
};
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
globalThis.MutationObserver = class { observe() {} };
await import("../src/companion/static/in-app.js");
const first = [...asked];

const told = [];
const say = (text) => {
  const line = new SpeechSynthesisUtterance(text);
  for (const what of ["start", "end", "error"]) line[`on${what}`] = () => told.push(what);
  speechSynthesis.speak(line);
  return asked.at(-1)[0];
};
beforeEach(() => {
  speechSynthesis.cancel();
  speechSynthesis.resume();
  asked = [];
  told.length = 0;
});

test("the colours of the phone follow the theme", () => assert.deepEqual(first, [["look", true]]));

test("a line is said, and tells when it starts and ends", () => {
  const n = say("Hello there");
  phoneVoice(n, "start", 0);
  phoneVoice(n, "end", 0);
  assert.deepEqual(told, ["start", "end"]);
});

test("after a pause it goes on at the word it was at", () => {
  const n = say("Hello there my friend");
  phoneVoice(n, "start", 0);
  phoneVoice(n, "word", 6);
  speechSynthesis.pause();
  phoneVoice(n, "end", 0); // Android's news of the stop
  assert.deepEqual(told, ["start"]);
  speechSynthesis.resume();
  const [again, rest] = asked.at(-1);
  assert.equal(rest, "there my friend");
  phoneVoice(again, "start", 0);
  phoneVoice(again, "word", 6);
  speechSynthesis.pause();
  speechSynthesis.resume();
  assert.equal(asked.at(-1)[1], "my friend");
  phoneVoice(asked.at(-1)[0], "end", 0);
  assert.deepEqual(told, ["start", "end"]);
});

test("nothing is said while paused, and a cancelled line stays quiet", () => {
  speechSynthesis.pause();
  speechSynthesis.speak(new SpeechSynthesisUtterance("Later"));
  assert.ok(asked.every((x) => x === "hush"));
  speechSynthesis.resume();
  assert.equal(asked.at(-1)[1], "Later");
  const n = say("Stop me");
  speechSynthesis.cancel();
  phoneVoice(n, "end", 0);
  assert.deepEqual(told, []);
});

const rebuilt = () => Buffer.from(asked.filter(([k]) => k === "part").map(([, part]) => part).join(""), "base64");
const settled = async (last) => {
  while (asked.at(-1)?.[0] !== last) await new Promise((r) => setTimeout(r, 5));
};

test("a file is saved whole, whatever its size", async () => {
  const bytes = Buffer.alloc(2_000_001, "TalkVerse");
  const href = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
  let stopped = false;
  clicked({ target: { closest: () => ({ href, download: "boat.png" }) }, preventDefault: () => (stopped = true) });
  await settled("save");
  assert.ok(stopped);
  assert.deepEqual([asked[0], asked.at(-1)], [["file", "boat.png"], ["save", "image/png"]]);
  assert.ok(rebuilt().equals(bytes));
});

test("a document opens in another app, and files can be shared with a text", async () => {
  const page = open("", "_blank");
  page.location = URL.createObjectURL(new Blob(["%PDF"], { type: "application/pdf" }));
  await settled("open");
  assert.deepEqual(asked[0], ["file", "Document.pdf"]);
  asked = [];
  const what = { files: [new File(["hi"], "note.txt", { type: "text/plain" })], text: "Look" };
  assert.ok(navigator.canShare(what));
  await navigator.share(what);
  assert.deepEqual(asked, [["file", "note.txt"], ["part", "aGk="], ["share", "text/plain", "Look"]]);
});
