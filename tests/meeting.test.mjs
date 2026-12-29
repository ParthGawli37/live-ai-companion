import assert from "node:assert/strict";
import { test } from "node:test";
import { ALONE, begin, heard, named, next, speaker, took, wrapUp } from "../src/companion/static/meeting-plan.js";

const PEOPLE = ["ann", "bob", "cat", "dan"].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
const WHO = PEOPLE.map((p) => p.id);
const minds = () => Object.fromEntries(WHO.map((id) => [id, { stance: `${id} thinks`, firm: 3, eager: 3, clash: null, title: `${id}'s talk` }]));
const flat = () => 0;

// Plays a whole session and returns its steps.
function play(session, { say = {}, most = 80, random = flat } = {}) {
  const said = [];
  const steps = [];
  while (steps.length < most) {
    const mine = say[steps.length];
    if (mine) {
      delete say[steps.length];
      said.push({ by: "", text: mine });
      heard(session, { text: mine }, PEOPLE);
    }
    const step = next(session, said, PEOPLE, random);
    steps.push(step);
    if (["pause", "notes"].includes(step.act)) break;
    if (step.act !== "wait") said.push({ by: step.by, text: "well" });
    took(session, step);
  }
  return steps;
}
const acts = (steps) => steps.map((s) => s.act);

test("a discussion lets everyone speak, nobody twice in a row, and then waits for you", () => {
  const steps = play(begin({ kind: "discussion", topic: "x", who: WHO, minds: minds() }));
  assert.equal(steps.at(-1).act, "pause");
  assert.equal(steps.length, ALONE + 1);
  const by = steps.slice(0, -1).map((s) => s.by);
  assert.deepEqual(new Set(by), new Set(WHO));
  assert.ok(by.every((id, i) => id !== by[i - 1]));
});

test("who is asked, who clashes and who cares gets the floor", () => {
  const session = begin({ kind: "discussion", topic: "x", who: WHO, minds: minds() });
  const said = WHO.map((by) => ({ by, text: "well" }));
  const after = (more) => speaker(session, [...said, more], PEOPLE, flat);
  assert.equal(after({ by: "", text: "what about you, cat?" }), "cat");
  assert.equal(after({ by: "ann", to: "bob", text: "no" }), "bob");
  session.minds.dan.clash = "ann";
  assert.equal(after({ by: "ann", text: "so there" }), "dan");
  session.minds.dan.clash = null;
  session.minds.cat.eager = 5;
  assert.equal(after({ by: "ann", text: "so there" }), "cat");
});

test("two people do not keep the floor for themselves", () => {
  const session = begin({ kind: "discussion", topic: "x", who: WHO, minds: minds() });
  const said = ["ann", "bob", "ann", "bob"].map((by) => ({ by, to: by === "ann" ? "bob" : "ann", text: "no" }));
  assert.ok(["cat", "dan"].includes(speaker(session, said, PEOPLE, flat)));
});

test("a meeting is opened and steered by its lead, and ends in a plan, votes and notes", () => {
  const session = begin({ kind: "meeting", topic: "x", who: WHO, lead: "bob", minds: minds() });
  const steps = play(session);
  assert.deepEqual(steps[0], { act: "open", by: "bob" });
  assert.ok(steps.some((s) => s.act === "steer" && s.by === "bob"));
  assert.deepEqual(acts(steps).slice(-5), ["propose", "vote", "vote", "vote", "notes"]);
});

test("a meeting can be told to decide now, and an objection to the plan is answered", () => {
  const session = begin({ kind: "meeting", topic: "x", who: WHO, lead: "bob", minds: minds() });
  took(session, session.queue[0]);
  wrapUp(session);
  const step = next(session, [], PEOPLE, flat);
  assert.deepEqual(step, { act: "propose", by: "bob" });
  took(session, step);
  heard(session, { text: "I don't like it" }, PEOPLE);
  assert.deepEqual(acts(play(session)), ["answer", "vote", "vote", "vote", "notes"]);
});

test("a conference has a talk, a question, an answer and time for yours, for everyone but the host", () => {
  const session = begin({ kind: "conference", topic: "x", who: WHO, lead: "dan", minds: minds() });
  const steps = play(session);
  assert.deepEqual(acts(steps), ["open", ...Array(3).fill(["speech", "ask", "answer", "wait"]).flat(), "end", "notes"]);
  for (let i = 1; i < 12; i += 4) {
    assert.notEqual(steps[i + 1].by, steps[i].by);
    assert.equal(steps[i + 2].by, steps[i].by);
  }
});

test("your question at a conference goes to the one you name, or to the last speaker", () => {
  for (const [text, by] of [["how do you know?", "ann"], ["Cat, do you agree?", "cat"]]) {
    const session = begin({ kind: "conference", topic: "x", who: WHO, lead: "dan", minds: minds() });
    const steps = play(session, { say: { 4: text } });
    assert.deepEqual(steps[4], { act: "answer", by });
    assert.equal(steps[5].act, "wait");
  }
});

test("ending a discussion or conference early goes to the notes", () => {
  for (const kind of ["discussion", "conference"]) {
    const session = begin({ kind, topic: "x", who: WHO, minds: minds() });
    took(session, session.queue[0]);
    wrapUp(session);
    assert.equal(next(session, [], PEOPLE).act, "notes");
  }
});

test("a mind changes with what was said, and it shows when someone gives way", () => {
  const session = begin({ kind: "discussion", topic: "x", who: WHO, minds: minds() });
  took(session, { act: "talk", by: "ann" }, { stance: "maybe not", firm: 2, thought: "hm", next: "bob" });
  assert.deepEqual([session.minds.ann.stance, session.minds.ann.moved, session.next], ["maybe not", true, "bob"]);
});

test("names are found as whole words, in any case", () => {
  assert.deepEqual(named("dan or ANN? not Bobby", PEOPLE), ["dan", "ann"]);
});
