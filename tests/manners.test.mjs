// Run with `node --test tests/manners.test.mjs`. pytest runs it too when Node is installed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Lists, Thoughts, afterName, asksForHelp, asksToGoOn, asksToStop, freshStart, gap, isNote, most, tidy, tidyChats } from "../src/companion/static/manners.js";
import { Turns } from "../src/companion/static/turns.js";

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

test("a real request is told apart from chat", () => {
  for (const text of [
    "help me plan a 2 day trip to goa", "can you guys plan my week", "tony i want to build a robot car, plan it for me",
    "should i take the job or stay", "what should i do about my exam", "discuss this and tell me", "let's plan the party",
    "i need advice", "how do i learn python", "yaar plan banao", "which phone should i buy", "Sheldon, explain the doppler effect",
  ]) assert.ok(asksForHelp(text), text);
  for (const text of [
    "just had the best pizza ever", "hey guys", "what are you up to", "i had a plan but whatever", "lol that helped", "im bored",
    "that movie was a design disaster", "how are you", "", "my plan failed haha",
  ]) assert.ok(!asksForHelp(text), text);
  assert.equal(most({ help: true }), 4);
});

test("the steps of a plan stay in one message", () => {
  const lists = new Lists();
  const out = ["Tony: do this", "- buy wheels", "2. test", "Bruce: careful", "- slowly"].flatMap((line) => lists.push(line));
  assert.deepEqual([...out, ...lists.rest()], ["Tony: do this\n- buy wheels\n2. test", "Bruce: careful\n- slowly"]);
  assert.deepEqual(lists.rest(), []);

  const turns = new Turns([{ id: "tony", name: "Tony" }, { id: "bruce", name: "Bruce" }]);
  const group = new Lists((line) => !turns.starts(line));
  const said = ["Tony:", "- Day 1: beach", "Total: 5000", "Bruce > Tony: careful", "it adds up"].flatMap((line) => group.push(line));
  assert.deepEqual([...said, ...group.rest()], ["Tony:\n- Day 1: beach\nTotal: 5000", "Bruce > Tony: careful\nit adds up"]);
  assert.deepEqual(turns.take("Tony:\n- Day 1: beach\nTotal: 5000"), { by: "tony", to: undefined, text: "- Day 1: beach\nTotal: 5000" });
});

test("status notes, bare scores and copied lines go, also from saved chats", () => {
  assert.equal(tidy("**(status: )**"), "");
  assert.equal(tidy("**(status: someone's hiding a really good toaster in that drawer, trust me)**"), "");
  assert.equal(tidy("Oh! The status thing. * * My bad"), "Oh! The status thing. My bad");
  assert.equal(tidy("bond relaxed and understood | trust 0 respect 0 compatibility 1 affection 1"), "");
  assert.equal(tidy("Penny: bond relaxed | trust 1"), "");
  for (const text of ["2 * 3 * 4", "my status: single", "be **bold** and *kind*", "* one\n* two"]) assert.equal(tidy(text), text);
  const say = (text, more) => ({ role: "assistant", text, ...more });
  const line = "penny loves sci-fi marathons";
  const chats = tidyChats({ leonard: { log: [say(line), { role: "user", text: line }, say("I'm into it."), say("I'm into it."), say(line), say(line, { starred: true })] } });
  assert.deepEqual(chats.leonard.log.map((m) => m.text), [line, line, "I'm into it.", "I'm into it.", line]);
});

test("marks in round brackets or stars go too, wherever they stand", () => {
  assert.equal(tidy("(voice) fine, i'll say it"), "fine, i'll say it");
  assert.equal(tidy("ok (type) sure (typing...)"), "ok sure");
  assert.equal(tidy("*typing* hold on *voice message*"), "hold on");
  assert.equal(tidy("[type] hi"), "hi");
  assert.equal(tidy("[status: feeling lucky]"), "");
  assert.equal(tidy("Status update: toaster fixed.\nanyway, you?"), "anyway, you?");
  for (const text of ["my type (tall)", "f(type)", "voice (noun)", "she has a *voice*", "status: single", "(status quo)"]) assert.equal(tidy(text), text);
});

test("a mark after a name does not hide who speaks", () => {
  assert.equal(afterName("Tony (voice): hey"), "Tony: [voice] hey");
  assert.equal(afterName("**Tony [typing]:** hey"), "**Tony:** hey");
  assert.equal(afterName("Note (see below): x"), "Note (see below): x");
  const turns = new Turns([{ id: "bruce", name: "Bruce" }, { id: "tony", name: "Tony" }]);
  assert.deepEqual(turns.take("Tony (voice): hey"), { by: "tony", to: undefined, text: "[voice] hey" });
});

const ASKED = "Tell me what you thought, and By the way my name is Parth";

test("thoughts are taken out, on one line or many", () => {
  const all = (...lines) => { const t = new Thoughts(); return lines.map((l) => t.push(l)); };
  assert.deepEqual(all("[thinking] he said tell me what I thought", "so about the text"), ["", "so about the text"]);
  assert.deepEqual(all("[thinking]", "he's nice", "hey"), ["", "", "hey"]);
  assert.deepEqual(all("<think>", "one", "two", "</think>hey", "you"), ["", "", "", "hey", "you"]);
  assert.deepEqual(all("(thinking) hm (/thinking) hey"), ["hey"]);
  assert.equal(new Thoughts().push("[thinking] hm, maybe", { voice: true }), "[thinking] hm, maybe");
  for (const text of ["thinking about you", "I was thinking: pizza?", "*thinking* pizza", "[1] think"]) assert.deepEqual(all(text), [text]);
});

test("a note about you is not a message", () => {
  assert.ok(isNote("he told me his name is Parth", ASKED));
  assert.ok(isNote("he told me his name is Parth", "Hi, I am Parth"));
  assert.ok(!isNote("he told me his name is Bob", "Hi, I am Parth"));
  assert.ok(isNote("Okay, the user wants a joke", "hi"));
  assert.ok(!isNote("he told me his name is Parth", "my brother is called Parth, what's his name again"));
  assert.ok(!isNote("he said what?", ASKED));
  assert.ok(!isNote("they said it might rain", ASKED));
  assert.ok(!isNote("and hey Parth, that's a solid name", ASKED));
});

test("saved thoughts and notes go", () => {
  const say = (text) => ({ role: "assistant", text });
  const { dafne } = tidyChats({ dafne: { log: [{ role: "user", text: ASKED }, say("[thinking] he said tell me what I thought"), say("so about the text first"), say("he told me his name is Parth")] } });
  assert.deepEqual(dafne.log.map((m) => m.text), [ASKED, "so about the text first"]);
});
