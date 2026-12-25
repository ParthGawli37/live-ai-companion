import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY, due, plan } from "../src/companion/static/schedule.js";

const NOW = new Date(2026, 11, 25, 20).getTime();
const days = Array.from({ length: 200 }, (_, i) => NOW + i * DAY);
const active = (posts) => days.filter((day) => plan({ id: "a", posts }, day).length).length;

test("how often someone posts depends on them, and nobody posts every day", () => {
  assert.ok(active("often") > active("sometimes") && active("sometimes") > active("rarely"));
  assert.ok(active("often") < days.length * 0.8);
  assert.ok(active("rarely") > 0);
  assert.equal(active("never"), 0);
});

test("a reload does not change the plan, and people post at different times", () => {
  const someone = { id: "a", posts: "often" };
  const day = days.find((d) => plan(someone, d).length);
  assert.deepEqual(plan(someone, day), plan(someone, day + 3_600_000));
  const starts = Array.from({ length: 40 }, (_, i) => plan({ id: `p${i}`, posts: "often" }, NOW)[0]).filter(Boolean);
  assert.equal(new Set(starts).size, starts.length);
});

test("one request writes for a few people, once each, and never twice", () => {
  const people = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, posts: "often" }));
  const { write, skip } = due(people, NOW, {});
  assert.equal(write.length, 6);
  assert.equal(new Set(write.map((p) => p.by)).size, 6);
  for (const { at } of [...write, ...skip]) assert.ok(at <= NOW && at > NOW - DAY);
  const handled = Object.fromEntries([...write, ...skip].map((p) => [p.key, p.at]));
  assert.deepEqual(due(people, NOW, handled), { write: [], skip: [] });
});
