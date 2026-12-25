import assert from "node:assert/strict";
import { test } from "node:test";

import { countOpen, momentAt, openedAt, pickMoments, rarity, waiting } from "../src/companion/static/earn.js";

const at = (...levels) => levels.map((level) => ({ level }));
const GIVES = { rooms: at(1, 4, 7, 10), stories: at(2, 5, 8), powers: at(3, 6, 9) };

test("every level opens one thing next to its card", () => {
  for (let level = 1; level <= 10; level++) assert.ok(openedAt(level, GIVES));
  assert.equal(countOpen(10, 10, GIVES), 20);
  assert.equal(countOpen(3, 3, GIVES), 6);
  assert.deepEqual([1, 4, 6, 8, 10].map(rarity), ["Common", "Uncommon", "Rare", "Epic", "Legendary"]);
});

test("a level that drops and comes back brings nothing twice", () => {
  assert.deepEqual(waiting(3, 0), [1, 2, 3]);
  assert.deepEqual(waiting(3, 3), []);
  assert.deepEqual(waiting(0, 5), []);
});

test("moments are real lines they said, with your words before them", () => {
  const lines = [
    { mine: true, text: "i got the job and i am so proud" },
    { mine: false, text: "ok" },
    { mine: false, text: "I am honestly proud of you, always!" },
    { mine: false, text: "```\ncode that is long\n```" },
    { mine: true, text: "thanks" },
    { mine: false, text: "What will you wear on the first day?" },
  ];
  assert.deepEqual(pickMoments(lines, 5), [2, 5]);
  assert.deepEqual(momentAt(lines, 5).map((m) => m.text), ["thanks", "What will you wear on the first day?"]);
  assert.equal(momentAt(lines, 2).length, 1);
});
