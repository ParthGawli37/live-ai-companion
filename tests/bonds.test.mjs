import assert from "node:assert/strict";
import { test } from "node:test";
import { LEVELS, Marks, PARTS, bestOf, bondOf, forServer, forgetNote, forgetPlan, giveUpPlace, guess, isLimited, learn, noticed, ringAt, unlockAt, levelFor, readMarks, resetBond, scoreOf, titleOf, xpOf } from "../src/companion/static/bonds.js";

const PENNY = { id: "penny", name: "Penny", inspired_by: "Penny", character_from: "The Big Bang Theory" };
const MUSK = { id: "musk", name: "Musk", inspired_by: "Elon Musk" };

function read(pieces, people) {
  const marks = new Marks();
  const shown = pieces.map((piece) => marks.push(piece)).join("") + marks.rest();
  return [shown, readMarks(marks.found, people)];
}

test("hidden lines never show, however the text is cut up", () => {
  const reply = "haha [laughs] okay\nsee [1]\n[bond that pun. wow | trust 1 respect +3 compatibility -1 affection 0]\n[remember They live in St. Louis. Since 2020]";
  for (const size of [1, 2, 3, 7, 1000]) {
    const [shown, found] = read(reply.match(new RegExp(`[^]{1,${size}}`, "g")), [PENNY]);
    assert.equal(shown.trim(), "haha [laughs] okay\nsee [1]");
    assert.deepEqual(found.get("penny"), {
      change: { trust: 1, respect: 3, compatibility: -1, affection: 0 },
      why: "that pun. wow",
      facts: ["They live in St. Louis. Since 2020"],
    });
  }
});

test("other words in brackets are left alone, and an unfinished mark is still read", () => {
  assert.equal(read(["[bon", "us] and [b"], [PENNY])[0], "[bonus] and [b");
  assert.equal(read(["[so [bond hm | trust 1"], [PENNY])[0], "[so ");
  const [shown, found] = read(["ok\n[bond trust: 9, compatibility: 2 | <nice>"], [PENNY]);
  assert.equal(shown, "ok\n");
  assert.deepEqual(found.get("penny").change, { trust: 3, compatibility: 2 });
  assert.equal(found.get("penny").why, "nice");
});

test("in a group each score belongs to who it names, and everyone hears the news", () => {
  const text =
    "Musk: lol\n[bond Musk: sloppy | trust -2]\nPenny: [bond Penny: cute | respect 2]\n[bond Penny: aww | respect 1 affection 1]\n" +
    "[remember Parth: has a cat]\n[bond Bob: hi | trust 3]\n[bond trust 3]";
  const [, found] = read([text], [PENNY, MUSK]);
  assert.deepEqual(found.get("musk"), { change: { trust: -2 }, why: "sloppy", facts: ["has a cat"] });
  assert.deepEqual(found.get("penny"), { change: { respect: 2, affection: 1 }, why: "cute", facts: ["has a cat"] });
  assert.equal(found.size, 2);
});

test("a relationship starts at level 0, and Stranger comes with the first chat", () => {
  assert.equal(bondOf("a").level, 0);
  assert.equal(scoreOf(bondOf("a")), 0);
  assert.equal(learn("a", { said: "hi" }), 1);
  assert.equal(bondOf("a").level, 1);
  assert.ok(bondOf("old-friend", Array.from({ length: 100 }, (_, i) => i)).level >= 2);
});

test("good company climbs through every level to the top, and rudeness goes down again", () => {
  const seen = new Set();
  let talks = 0;
  while (bondOf("b").level < 10 && talks < 5000) {
    talks += 1;
    learn("b", { change: { trust: 1, respect: 1, compatibility: 1, affection: 1 } });
    seen.add(bondOf("b").level);
  }
  assert.deepEqual([...seen], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(talks > 100 && talks < 600, `${talks} replies`);
  for (let i = 0; i < 8; i++) learn("b", { change: { trust: -3, affection: -3 } });
  assert.ok(bondOf("b").level < 10);
  assert.equal(bestOf("b"), 10);
  for (let i = 0; i < 400; i++) learn("b", { change: { trust: -3, respect: -3, compatibility: -3, affection: -3 } });
  assert.ok(bondOf("b").level <= 3);
  assert.ok(PARTS.every(([part]) => part === "familiarity" || bondOf("b").parts[part] === 0));
});

test("the top is harder to reach with someone real, and has its own prize", () => {
  const repliesTo = (level, id, person) => {
    let talks = 0;
    while (bondOf(id).level < level) {
      learn(id, { change: { trust: 1, respect: 1, compatibility: 1, affection: 1 }, person });
      talks += 1;
    }
    return talks;
  };
  assert.equal(repliesTo(6, "made-up", PENNY), repliesTo(6, "real", MUSK));
  assert.ok(repliesTo(10, "real", MUSK) > 1.8 * repliesTo(10, "made-up", PENNY));
  assert.equal(ringAt(MUSK, 10), "legendary");
  assert.equal(ringAt(PENNY, 10), "gold");
  assert.notEqual(unlockAt(MUSK, 10)[0], unlockAt(PENNY, 10)[0]);
});

test("someone guarded warms up slowly, cools off fast and notices lazy replies", () => {
  const VESNA = { id: "vesna", name: "Vesna", guarded: true };
  const kind = { trust: 2, respect: 2, compatibility: 2, affection: 2 };
  for (let i = 0; i < 20; i++) {
    learn("easy", { change: kind });
    learn("hard", { change: kind, person: VESNA });
  }
  const [easy, hard] = [scoreOf(bondOf("easy")), scoreOf(bondOf("hard"))];
  assert.ok(hard < 0.7 * easy);
  learn("easy", { change: { trust: -2 } });
  learn("hard", { change: { trust: -2 }, person: VESNA });
  assert.ok(hard - scoreOf(bondOf("hard")) > easy - scoreOf(bondOf("easy")));
  const before = scoreOf(bondOf("hard"));
  learn("hard", { change: kind, said: "ok", person: VESNA });
  assert.ok(scoreOf(bondOf("hard")) < before);
});

test("an insult never raises anything, whatever the model says", () => {
  learn("d", { change: { trust: 3 } });
  const before = scoreOf(bondOf("d"));
  learn("d", { change: { trust: 0, respect: 1 }, why: "so funny", said: "you're boring, shut up" });
  assert.ok(scoreOf(bondOf("d")) < before);
  assert.notEqual(bondOf("d").moments.at(-1).text, "so funny");
});

test("a full last level waits until a place is free", () => {
  const good = { trust: 3, respect: 3, compatibility: 3, affection: 3 };
  for (let i = 0; i < 400; i++) learn("e", { change: good, full: true });
  assert.equal(bondOf("e").level, 9);
  assert.equal(learn("e", { change: good }), 10);
  giveUpPlace("e");
  assert.equal(bondOf("e").level, 9);
  learn("e", { said: "hi" });
  assert.equal(bondOf("e").level, 9);
  assert.ok(isLimited({ top_level: "Soulmate" }) && !isLimited({ top_level: "Ultimate Bond" }));
});

test("a level holds when the score wobbles around its start", () => {
  const from = LEVELS[4][1];
  assert.equal(levelFor(from - 1, 4), 4);
  assert.equal(levelFor(from - 1, 3), 3);
  assert.equal(levelFor(from - 4, 4), 3);
  assert.equal(levelFor(0, 9), 1);
});

test("memories are kept once, sent along, and can be deleted", () => {
  learn("c", { facts: ["Has a sister called Mia", "has a sister called mia."] });
  assert.deepEqual(forServer("c").notes, ["Has a sister called Mia"]);
  forgetNote("c", bondOf("c").notes[0]);
  assert.deepEqual(forServer("c").notes, []);
  learn("c", { facts: ["Likes tea"] });
  resetBond("c");
  assert.deepEqual(forServer("c", [1, 2]), { trust: 0, familiarity: 0, respect: 0, compatibility: 0, affection: 0, level: 0, notes: [] });
});

test("without scores from the model your words are read simply", () => {
  assert.deepEqual(guess("hahaha thanks"), { compatibility: 1, trust: 1 });
  assert.equal(guess("you are so stupid").respect, -2);
  assert.deepEqual(guess("my laptop is stupid"), {});
});

test("what you tell about yourself is remembered even if the model forgets to", () => {
  assert.deepEqual(noticed("lol ok. I'm learning guitar for my sister Mia's wedding in march"), ["You said: I'm learning guitar for my sister Mia's wedding in march"]);
  for (const text of ["my password is hunter2 lol", "my dog?", "what is my job then?", "i love you", "that movie was great"]) assert.deepEqual(noticed(text), []);
  learn("g", { said: "i work at the lab now" });
  learn("g", { said: "i live in Pune now", facts: ["Lives in Pune"] });
  assert.deepEqual(bondOf("g").notes.map((note) => note.text), ["You said: i work at the lab now", "Lives in Pune"]);
});

test("the server names the last level", () => {
  assert.equal(titleOf(MUSK, 10), "Ultimate Bond");
  assert.equal(titleOf({ ...PENNY, top_level: "Soulmate" }, 10), "Soulmate");
  assert.equal(titleOf({ ...PENNY, top_level: "Soulmate" }, 9), "Special Bond");
});

test("XP shows the way to the next level", () => {
  const [, from] = LEVELS[6];
  const [, to] = LEVELS[7];
  assert.equal(xpOf({ level: 6 }, from), 0);
  assert.equal(xpOf({ level: 6 }, from + 0.72 * (to - from)), 720);
  assert.equal(xpOf({ level: 6 }, from - 2), 0);
  assert.equal(xpOf({ level: 9 }, 99), 1000);
  assert.equal(xpOf({ level: 0 }, 0), 0);
});

test("conversations are counted by the hour of silence between them", () => {
  const hour = 3_600_000;
  const start = 1_800_000_000_000;
  assert.equal(bondOf("f", [start, start + 1000, start + 3 * hour]).talks, 2);
  learn("f", { times: [start, start + 3 * hour], at: start + 3 * hour + 5000 });
  assert.equal(bondOf("f").talks, 2);
  learn("f", { at: start + 9 * hour });
  assert.equal(bondOf("f").talks, 3);
});

test("a hidden line without its first word stays hidden and still counts", () => {
  const reply =
    "Sheldon: Protocols are non-negotiable.\n\n[Penny: Cheerful, excited | trust 1 respect 0 compatibility 1 affection 2]\n" +
    "[Sheldon: Mildly amused | trust 0 respect 1 compatibility -1 affection 0]\n[remember Works at a lab]";
  for (const size of [1, 7, 1000]) {
    const marks = new Marks();
    let shown = "";
    for (let i = 0; i < reply.length; i += size) shown += marks.push(reply.slice(i, i + size));
    shown += marks.rest();
    assert.equal(shown.trim(), "Sheldon: Protocols are non-negotiable.");
    const read = readMarks(marks.found, [{ id: "penny", name: "Penny" }, { id: "sheldon", name: "Sheldon" }]);
    assert.equal(read.get("penny").change.affection, 2);
    assert.equal(read.get("sheldon").change.compatibility, -1);
    assert.equal(read.get("penny").why, "Cheerful, excited");
    assert.deepEqual(read.get("sheldon").facts, ["Works at a lab"]);
  }
});

test("other words in brackets are shown", () => {
  for (const text of ["[😂] haha", "see [this | that] and [open", "[voice] hey", "a [b [c] d]\nnext", "[I trust 2 people]"]) {
    for (const size of [1, 1000]) {
      const marks = new Marks();
      let shown = "";
      for (let i = 0; i < text.length; i += size) shown += marks.push(text.slice(i, i + size));
      assert.equal(shown + marks.rest(), text);
      assert.equal(marks.found.length, 0);
    }
  }
});

test("a plan belongs to whoever made it", () => {
  const people = [{ id: "a", name: "Ann" }, { id: "z", name: "Zed" }];
  const marks = new Marks();
  marks.push("Ann: hi\n[plan Ann: ask about the exam]\n[plan Zed: none]\n[remember Zed: likes tea]");
  marks.rest();
  const read = readMarks(marks.found, people);
  assert.equal(read.get("a").plan, "ask about the exam");
  assert.equal(read.get("z").plan, undefined);
  assert.deepEqual([read.get("a").facts, read.get("z").facts], [[], ["likes tea"]]);
  learn("a", { ...read.get("a"), times: [], at: Date.now() });
  assert.equal(forServer("a", []).plan, "ask about the exam");
  learn("a", { times: [], at: Date.now() });
  assert.equal(forServer("a", []).plan, "ask about the exam");
  forgetPlan("a");
  assert.equal(forServer("a", []).plan, undefined);
});

test("gauges copied by a model are not a score", () => {
  const [, found] = read(["ok\n[bond friendly | trust 30 respect 30 compatibility 1 affection 30]"], [PENNY]);
  assert.deepEqual(found.get("penny").change, { compatibility: 1 });
});

test("hidden lines stay hidden when a model spoils their form", () => {
  const cases = [
    ["see you\nbond relaxed and understood | trust 0 respect 0 compatibility 1 affection 1", "see you"],
    ["see you\n**bond: relaxed | trust 1 respect 0**\n", "see you"],
    ["see you\n[remember] they love sci-fi marathons", "see you"],
    ["see you\n[remember]\nthey love sci-fi marathons", "see you"],
    ["see you\n[plan] ask about the film\n[bond nice | trust 1]", "see you"],
    ["[remember]\nhey you\nhow was it", "hey you\nhow was it"],
    ["bonds are strong\nbond with me | ok", "bonds are strong\nbond with me | ok"],
    ["Note: b\nbonding time", "Note: b\nbonding time"],
    ["[bond nice | trust 1]\nhey", "hey"],
  ];
  for (const [reply, wanted] of cases) {
    for (const size of [1, 2, 5, 1000]) {
      const [shown] = read(reply.match(new RegExp(`[^]{1,${size}}`, "g")), [PENNY]);
      assert.equal(shown.trim(), wanted, `${size}: ${reply}`);
    }
  }
  const [, scored] = read([cases[0][0]], [PENNY]);
  assert.deepEqual(scored.get("penny").change, { trust: 0, respect: 0, compatibility: 1, affection: 1 });
  assert.equal(scored.get("penny").why, "relaxed and understood");
  assert.deepEqual(read([cases[2][0]], [PENNY])[1].get("penny").facts, ["they love sci-fi marathons"]);
  assert.equal(read([cases[4][0]], [PENNY])[1].get("penny").plan, "ask about the film");
});
