import assert from "node:assert/strict";
import { test } from "node:test";

import { copyOf, countReactions, findQuoted, pin, pinned, quoteOf, react, reactAs, toHistory, trim, unsend, whoReacted } from "../src/companion/static/messages.js";

const names = { sheldon: "Sheldon", musk: "Musk" };
const read = (log, id = "sheldon") => toHistory(log, { id, name: (one) => names[one], words: (m) => m.text }).map((m) => m.content);
const me = (text, at, more = {}) => ({ role: "user", text, at, ...more });
const them = (text, at, more = {}) => ({ role: "assistant", text, at, ...more });

test("a plain chat reaches the model unchanged", () => {
  assert.deepEqual(read([me("hi", 1), them("hello", 2)]), ["hi", "hello"]);
  const group = [them("no", 1, { by: "sheldon", to: "musk", quote: { by: "musk", text: "yes" } }), them("ok", 2, { by: "musk", to: "you" })];
  assert.deepEqual(read(group, "g1"), ["Sheldon > Musk: no", "Musk > You: ok"]);
});

test("the model is told which message you answer", () => {
  const spot = them("that is my spot", 1);
  assert.equal(read([spot, me("why", 2, { quote: quoteOf(spot, "sheldon") })]).at(-1), '(Replying to your message "that is my spot") why');
  const mine = me("hm", 1);
  assert.equal(read([mine, me("I mean yes", 2, { quote: quoteOf(mine, "sheldon") })]).at(-1), '(Replying to my own message "hm") I mean yes');
  const musk = them("mars", 1, { by: "musk" });
  assert.equal(read([musk, me("when", 2, { quote: quoteOf(musk, "g1") })], "g1").at(-1), `(Replying to Musk's message "mars") when`);
});

test("a reaction is told once, with what you wrote after it", () => {
  const joke = them("soup", 1);
  react(joke, "😂", 5);
  assert.deepEqual(read([joke, me("before", 3), me("after", 6)]), ["soup", "before", '(I reacted 😂 to your message "soup") after']);
  assert.deepEqual(read([joke]), ["soup", '(I reacted 😂 to your message "soup")']);
  react(joke, "😂");
  assert.deepEqual(read([joke]), ["soup"]);
});

test("deleted and forwarded messages say so, and no message is ever empty", () => {
  const secret = me("the code is 1234", 1, { voice: { id: "v" }, starred: true, reaction: "👍" });
  unsend(secret);
  assert.deepEqual(secret, { role: "user", at: 1, text: "", deleted: true });
  assert.deepEqual(read([secret]), ["(I deleted this message)"]);
  assert.match(read([me("look", 1, copyOf(them("look", 0)))])[0], /^\(Forwarded .*\) look$/);
  assert.equal(copyOf(me("mine", 1)).forwarded, undefined);
  assert.equal(copyOf(me("theirs", 1, { forwarded: true })).forwarded, true);
});

test("a quote finds its message until that is deleted", () => {
  const log = [me("a", 1), them("b", 1), them("c", 2, { by: "musk" })];
  assert.equal(findQuoted(log, quoteOf(log[1], "sheldon")), 1);
  assert.equal(findQuoted(log, quoteOf(log[0], "sheldon")), 0);
  assert.equal(findQuoted(log, quoteOf(log[2], "g1")), 2);
  assert.equal(findQuoted(log, { by: "musk", text: "saved before quotes had a time" }), -1);
  const quote = quoteOf(log[0], "sheldon");
  unsend(log[0]);
  assert.equal(findQuoted(log, quote), -1);
});

test("three pins at most, and they end by themselves", () => {
  const log = [1, 2, 3, 4].map((at) => me(`${at}`, at));
  log.forEach((message, i) => pin(log, message, 100, 10 + i));
  assert.deepEqual(pinned(log, 20).map((m) => m.text), ["4", "3", "2"]);
  assert.deepEqual(pinned(log, 200), []);
});

test("each person has one reaction, and a new one takes its place", () => {
  const message = me("cake", 1);
  reactAs(message, "sheldon", "😂");
  reactAs(message, "musk", "😂");
  reactAs(message, "sheldon", "❤️");
  assert.deepEqual(whoReacted(message), [{ by: "musk", emoji: "😂" }, { by: "sheldon", emoji: "❤️" }]);
  react(message, "❤️", 5);
  assert.deepEqual(whoReacted(message)[0], { you: true, emoji: "❤️" });
  assert.deepEqual([...countReactions(whoReacted(message))], [["❤️", 2], ["😂", 1]]);
  assert.deepEqual(whoReacted(me("nothing", 1)), []);
});

test("an older reaction has a name only where there is one person it can be", () => {
  const old = me("cake", 1, { reaction: "😂❤️" });
  assert.deepEqual(whoReacted(old), [{ emoji: "😂" }, { emoji: "❤️" }]);
  assert.deepEqual(whoReacted(me("cake", 1, { reaction: "😂" }), "sadie"), [{ by: "sadie", emoji: "😂" }]);
  // They reacted again since, which replaces the old one.
  const again = me("cake", 1, { reaction: "😂" });
  reactAs(again, "sadie", "👍");
  assert.deepEqual(whoReacted(again, "sadie"), [{ by: "sadie", emoji: "👍" }]);
});

test("a long chat loses its oldest messages but not the starred and pinned ones", () => {
  const log = Array.from({ length: 10 }, (_, i) => me(`${i}`, i));
  log[0].starred = true;
  log[1].pin = { at: 1, until: 100 };
  log[2].pin = { at: 1, until: 5 };
  trim(log, 6, 50);
  assert.deepEqual(log.map((m) => m.text), ["0", "1", "6", "7", "8", "9"]);
});
