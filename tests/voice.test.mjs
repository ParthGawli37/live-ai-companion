// Run with `node --test tests/voice.test.mjs`. pytest runs it too when Node is installed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { forModel, loudnessBars, preview, takeVoice } from "../src/companion/static/voice.js";

test("a line marked [voice] becomes a voice message", () => {
  assert.equal(takeVoice("[voice] [laughs] no way!"), "[laughs] no way!");
  assert.equal(takeVoice("[Voice]: hi"), "hi");
  assert.equal(takeVoice("[voice]"), "");
  assert.equal(takeVoice("my [voice] is gone"), null);
  for (const mark of ["(voice)", "(Voice message):", "[voice note]", "*voice*", "🎤 [voice]"]) assert.equal(takeVoice(`${mark} hi`), "hi");
  assert.equal(takeVoice("[voice, excited] hi"), "[excited] hi");
  assert.equal(takeVoice("[voice][angry] hi"), "[angry] hi");
  assert.equal(takeVoice("voice is gone"), null);
});

test("the model reads voice messages as marked transcripts", () => {
  const voice = { id: "x", seconds: 2, bars: [] };
  assert.equal(forModel({ text: "hello" }), "hello");
  assert.equal(forModel({ text: "hello", voice }), "[voice] hello");
  assert.match(forModel({ text: "", voice }), /^\[voice\] \(.+\)$/);
});

test("the chat list shows a voice message by its length", () => {
  assert.equal(preview({ text: "hello", voice: { seconds: 67.4 } }), "🎤 Voice message (1:07)");
  assert.equal(preview({ text: "*hello*" }), "hello");
});

test("bars follow the loudness and fill the height", () => {
  const samples = new Float32Array(1000).map((_, i) => (i < 500 ? 0.01 : 0.2));
  const bars = loudnessBars(samples, 10);
  assert.equal(bars.length, 10);
  assert.equal(bars[9], 9);
  assert.ok(bars[0] >= 1 && bars[0] < 3);
  assert.deepEqual(loudnessBars(new Float32Array(100), 4), [1, 1, 1, 1]);
});
