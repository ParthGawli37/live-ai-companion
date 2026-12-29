import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { refill } from "../src/companion/static/news.js";

const text = (name) => readFileSync(new URL(`../src/companion/static/${name}`, import.meta.url), "utf8");

test("news goes into the same object, which others hold on to", () => {
  const chats = { nami: 1, gone: 2 };
  refill(chats, { nami: 3, added: 4 });
  assert.deepEqual(chats, { nami: 3, added: 4 });
  const groups = [1, 2, 3];
  refill(groups, [4]);
  assert.deepEqual(groups, [4]);
});

test("the page asks for all of the app's files at once", () => {
  const used = new Set();
  const follow = (name) => {
    if (used.has(name)) return;
    used.add(name);
    for (const [, next] of text(name).matchAll(/(?:from|import)\s*\(?\s*"\.\/([\w-]+\.js)"/g)) follow(next);
  };
  follow("start.js");
  const asked = [...text("index.html").matchAll(/rel="modulepreload" href="([^"]+)"/g)].map(([, name]) => name);
  assert.deepEqual(asked.sort(), [...used].sort());
});
