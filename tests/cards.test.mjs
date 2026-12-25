import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import test from "node:test";
import { DEALS } from "../src/companion/static/deals.js";
import { POSES, figure, isDrawn } from "../src/companion/static/figures.js";
import { BACKDROPS } from "../src/companion/static/scenes.js";

const folder = new URL("../personalities/", import.meta.url);
const people = readdirSync(folder).filter((f) => /^[^_].*\.toml$/.test(f)).map((f) => f.slice(0, -5));

test("everyone who ships has ten cards", () => {
  assert.deepEqual(Object.keys(DEALS).sort(), people.sort());
  for (const [id, deals] of Object.entries(DEALS)) assert.equal(deals.length, 10, id);
});

test("no two cards are the same", () => {
  const seen = new Set();
  for (const [id, deals] of Object.entries(DEALS)) {
    const poses = deals.filter((d) => !d.startsWith("photo")).map((d) => d.split(" ")[0]);
    assert.equal(new Set(poses).size, poses.length, `${id} has a pose twice`);
    for (const deal of deals) {
      const card = deal.startsWith("photo") ? `${id} ${deal}` : deal;
      assert.ok(!seen.has(card), card);
      seen.add(card);
    }
  }
});

test("every card can be made", () => {
  for (const [id, deals] of Object.entries(DEALS)) {
    for (const deal of deals) {
      const [pose, place] = deal.split(" ");
      if (pose === "photo") {
        assert.ok(existsSync(new URL(`cards/${id}-${place}.jpg`, folder)), `${id} ${deal}`);
        continue;
      }
      assert.ok(isDrawn(id) && pose in POSES && BACKDROPS.includes(place), `${id} ${deal}`);
      assert.doesNotMatch(figure(id, pose), /undefined|NaN|null/);
    }
  }
});
