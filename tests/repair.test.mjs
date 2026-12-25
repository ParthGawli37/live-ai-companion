import assert from "node:assert/strict";
import { test } from "node:test";
import "../src/companion/static/repair.js";

const { clean } = globalThis.repair;

function storage(entries) {
  const kept = new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return {
    getItem: (name) => kept.get(name) ?? null,
    setItem: (name, value) => kept.set(name, value),
    removeItem: (name) => kept.delete(name),
    all: () => Object.fromEntries(kept),
  };
}

const GOOD = {
  chats: { sheldon: { log: [{ role: "user", text: "hi", at: 1, voice: { id: "v1" } }], unread: 2, draft: "so" } },
  groups: [{ id: "g1", name: "Us", members: ["sheldon", "sadie"] }],
  calls: [{ id: "sheldon", at: 1, ms: 0 }],
  bonds: { sheldon: { points: 4 } },
  rewards: { sheldon: { opened: 2 } },
  status: { posts: [{ by: "sheldon", text: "Trains.", at: 1 }], handled: { "sheldon-1": 1 } },
};

test("a reset puts the looks back and leaves everything else exactly as it was", () => {
  const rest = { ...GOOD, "my-name": "Sam", "my-picture": "data:x", route: "local", notify: "yes", statuses: "no" };
  const store = storage({ ...rest, theme: "dark", "text-size": "large", doodles: "no", "enter-sends": "no" });
  clean(store);
  assert.deepEqual(store.all(), storage(rest).all());
});

test("damaged entries are set aside and the good ones next to them stay", () => {
  const chats = { ...GOOD.chats, bad: null, worse: { log: "x" }, odd: { log: [null, { role: "user", text: "ok" }, {}] } };
  const groups = [...GOOD.groups, { id: "g2" }, null];
  const store = storage({ chats, groups, bonds: "{not json" });
  clean(store);
  const saved = store.all();
  assert.deepEqual(JSON.parse(saved.chats), { ...GOOD.chats, odd: { log: [{ role: "user", text: "ok" }] } });
  assert.deepEqual(JSON.parse(saved.groups), GOOD.groups);
  assert.equal(saved.bonds, undefined);
  assert.equal(saved["damaged-bonds"], "{not json");
  assert.deepEqual(JSON.parse(saved["damaged-chats"]), chats);
});

test("a full storage loses nothing", () => {
  const store = storage({ bonds: "{not json" });
  store.setItem = () => {
    throw new Error("full");
  };
  clean(store);
  assert.deepEqual(store.all(), { bonds: "{not json" });
});
