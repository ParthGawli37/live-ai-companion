// Run with `node --test tests/voices.test.mjs`. pytest runs it too when Node is installed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asTable, kind, state } from "../src/companion/static/voice-list.js";

const zed = {
  name: "Zed", voice: { id: "abc", title: "Old Tom" }, chosen: false, heard: false, about: "Sly\nand slow",
  gender: "male", age: "young", language: "en", accent: "british spanish", pitch: "low", style: "sly", speed: 1,
};

test("the kind of voice is said in words, and unknown parts are left out", () => {
  assert.equal(kind(zed), "Young male, British Spanish accent, English, low pitch");
  assert.equal(kind({ language: "fr" }), "Fr");
});

test("the state says who chose the voice, why it may be used and whether it was heard", () => {
  assert.equal(state(zed), "Picked by the app, not heard yet");
  const own = { ...zed, chosen: true, heard: true, rights: "you have a licence", source: "Shop" };
  assert.equal(state(own, ["Ann"]), "Chosen by you (you have a licence: Shop), has spoken, same voice as Ann");
  assert.match(state({ ...zed, voice: null }), /^No voice yet/);
});

test("the copied list is a table with one line for each person", () => {
  const lines = asTable([zed, { ...zed, name: "Ann" }]).split("\n");
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1].split("\t").slice(0, 3), ["Zed", "Old Tom", "abc"]);
  assert.match(lines[1], /same voice as Ann/);
});
