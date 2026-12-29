// Run with `node --test tests/manners.test.mjs`. pytest runs it too when Node is installed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksToGoOn, asksToStop, freshStart, gap, most, tidy, tidyChats } from "../src/companion/static/manners.js";

test("marks a model leaks into its text are taken out", () => {
  assert.equal(tidy("actually, i was just about to... [voice] contemplate it"), "actually, i was just about to... contemplate it");
  assert.equal(tidy("the... [typing] optimization possibilities."), "the... optimization possibilities.");
  assert.equal(tidy("so [voice], yes [typing...]"), "so, yes");
  assert.equal(tidy("hey, easy there. i'm right here. bold"), "hey, easy there. i'm right here.");
  assert.equal(tidy("love it ✨ *bold*"), "love it ✨");
  assert.equal(tidy("ok [laughs] fine"), "ok fine");
  assert.equal(tidy("ok [laughs] fine [typing]", { voice: true }), "ok [laughs] fine");
  assert.equal(tidy("nice [react 😂]"), "nice");
});

test("ordinary text stays as it is", () => {
  for (const text of [
    "that was bold", "black? bold", "be *bold*", "row[text] = 1", "[text](https://example.com)", "[1] first",
    "```\n[voice]\n```", "a  b", "[sic] he said", "", "hum along",
  ]) assert.equal(tidy(text), text);
});

test("saved chats are cleaned, except what you wrote", () => {
  const chats = tidyChats({
    g: { log: [
      { role: "user", text: "what is [voice]" },
      { role: "assistant", text: "so... [voice] hi", quote: { by: "a", text: "x [typing] y" } },
      { role: "assistant", text: "[typing]" },
      { role: "assistant", text: "[laughs] hi", voice: { seconds: 1 } },
      { role: "assistant", text: "", deleted: true },
      { role: "assistant", text: "", file: { kind: "picture" } },
    ] },
    odd: {},
  });
  assert.deepEqual(chats.g.log.map((m) => m.text), ["what is [voice]", "so... hi", "[laughs] hi", "", ""]);
  assert.equal(chats.g.log[1].quote.text, "x y");
});

test("nobody opens every message with the same word", () => {
  assert.equal(freshStart("actually, i disagree", ["actually, i was here"]), "i disagree");
  assert.equal(freshStart("okay, okay, space toast", ["okay, fine"]), "space toast");
  assert.equal(freshStart("dude!! no", ["dude!! yes"]), "no");
  assert.equal(freshStart("actually, i disagree", ["hey, no"]), "actually, i disagree");
  assert.equal(freshStart("dude!!", ["dude!! yes"]), "dude!!");
  assert.equal(freshStart("no way", ["no, way"]), "no way");
});

test("a group leaves time to read", () => {
  const long = "x".repeat(150);
  assert.ok(gap(long, "ok") > 7000);
  assert.ok(gap("ok", "sure") < 3500);
  assert.ok(gap("ok", "that sounds like a good plan to me") > 7000);
  assert.ok(gap(long, long) <= 20_000);
  assert.ok(gap("ok", "sure", true) > gap("ok", "sure"));
});

test("few answer, unless you ask everyone", () => {
  assert.equal(most(), 3);
  assert.equal(most({ nudge: "quiet" }), 2);
  assert.equal(most({ calm: true }), 2);
  assert.equal(most({ said: "what does everyone think" }), 6);
});

test("asking them to stop is understood", () => {
  for (const text of [
    "Stop guys slow down", "stop", "STOP!!", "slow down please", "wait", "guys wait", "too fast", "you are too fast",
    "you're going way too fast", "shut up all of you", "one at a time", "ruko yaar", "bas karo", "hold on a sec", "Stop talking 😭",
  ]) assert.ok(asksToStop(text), text);
  assert.ok(asksToStop("Sheldon stop, Mr. T too fast", ["Sheldon", "Mr. T"]));
  for (const text of [
    "don't stop", "stop by the shop on the way", "wait what", "can't wait", "the bus stop is far", "why did he stop",
    "enough about cars, what about bikes", "how do i slow down time", "ok", "you all are great", "Raj, wait for Leonard", "",
  ]) assert.ok(!asksToStop(text), text);
});

test("they can be told to go on", () => {
  for (const text of ["ok go on", "continue", "you can talk again"]) assert.ok(asksToGoOn(text) , text);
  for (const text of ["let's not go on", "", undefined]) assert.ok(!asksToGoOn(text));
});
