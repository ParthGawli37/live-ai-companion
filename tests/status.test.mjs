import assert from "node:assert/strict";
import { test } from "node:test";

import { DAY, due, photosFor, pickPhoto, pictureFor, plan } from "../src/companion/static/schedule.js";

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

const keys = Array.from({ length: 1000 }, (_, i) => `p ${i}`);
const count = (person, about = {}) => {
  const all = keys.map((key) => pictureFor(person, key, { used: new Map(), canMake: true, now: NOW, ...about }));
  return { saved: all.filter((p) => p.photo).length, fresh: all.filter((p) => p.fresh).length, all };
};
const pictures = [{ id: "a", use: "both", checked: true }, { id: "b", use: "status", checked: true }, { id: "c", use: "profile" }];

test("someone with saved pictures mostly posts those, and only the ones meant for it", () => {
  assert.deepEqual(photosFor({ library: { pictures } }).map((p) => p.id), ["a", "b"]);
  assert.deepEqual(photosFor({}), []);
  const { saved, fresh, all } = count({ library: { pictures } });
  assert.ok(saved > 700 && saved < 900 && fresh === 0);
  assert.deepEqual(new Set(all.map((p) => p.photo).filter(Boolean)), new Set(["a", "b"]));
});

test("new pictures come from saved drawings of characters, never from someone real", () => {
  const drawn = { pictures: [{ id: "a", use: "both", checked: true, model: true }] };
  const character = count({ inspired_by: "Zed", character_from: "A show", library: drawn });
  assert.ok(character.fresh > 300 && character.saved > 300);
  assert.equal(count({ inspired_by: "Someone", library: drawn }).fresh, 0);
  assert.equal(count({ library: drawn }, { canMake: false }).fresh, 0);
});

test("without saved pictures some posts get a new one", () => {
  const { fresh, saved } = count({});
  assert.ok(fresh > 300 && fresh < 500 && saved === 0);
  assert.equal(count({}, { canMake: false }).fresh, 0);
});

test("a saved picture rests before it is posted again", () => {
  const photos = [{ id: "a" }, { id: "b" }];
  const used = new Map([["a", NOW - 3 * DAY], ["b", NOW - 5 * DAY]]);
  assert.equal(pickPhoto(photos, 0.1, new Map([["a", 1]]), 2 * DAY, NOW).id, "b");
  assert.equal(pickPhoto(photos, 0.1, used, 2 * DAY, NOW).id, "b");
  assert.equal(pickPhoto(photos, 0.1, used, 6 * DAY, NOW), undefined);
  assert.equal(pickPhoto([], 0.1), undefined);
});
