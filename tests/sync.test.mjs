import assert from "node:assert/strict";
import { test } from "node:test";

import { batch, changes, combine, copyOf, fingerprint, isDue, join, markFor, parts, put, trade } from "../src/companion/static/sync.js";

// A browser's storage, and a server that keeps rows the way vault.py does.
const browser = (saved = {}) => {
  const all = new Map(Object.entries(saved).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return {
    getItem: (name) => all.get(name) ?? null,
    setItem: (name, value) => all.set(name, String(value)),
    removeItem: (name) => all.delete(name),
    read: (name) => JSON.parse(all.get(name) ?? "null"),
  };
};
const server = () => {
  const rows = new Map();
  let rev = 0;
  return {
    rows,
    async send({ since, items }) {
      const written = {};
      let from = since;
      for (const { name, value, base } of items) {
        const now = rows.get(name);
        if (now && now.rev !== base) {
          from = Math.min(from, now.rev - 1);
          continue;
        }
        rows.set(name, { value, rev: ++rev });
        written[name] = rev;
      }
      const news = [...rows].filter(([name, row]) => row.rev > from && !(name in written));
      return { written, items: news.map(([name, row]) => ({ name, ...row })), rev, more: false };
    },
  };
};
const device = (saved) => ({ store: browser(saved), synced: { rev: 0, items: {} } });
const message = (at, text, more = {}) => ({ role: "user", text, at, ...more });
const chat = (...log) => ({ log, unread: 0 });

test("a new device gets everything and sends nothing back", async () => {
  const online = server();
  const laptop = device({ chats: { nami: chat(message(1, "hi")) }, theme: "dark", groups: [{ id: "g" }], other: "x" });
  await trade(laptop.store, laptop.synced, online.send);
  const phone = device();
  assert.equal(await trade(phone.store, phone.synced, online.send), "changed");
  assert.deepEqual(phone.store.read("chats"), laptop.store.read("chats"));
  assert.equal(phone.store.getItem("theme"), "dark");
  assert.equal(phone.store.getItem("other"), null);
  assert.deepEqual(changes(phone.store, phone.synced), []);
  assert.equal(await trade(phone.store, phone.synced, online.send), "same");
});

test("two devices that wrote in the same chat both keep every message", async () => {
  const online = server();
  const [laptop, phone] = [device({ chats: { nami: chat(message(1, "hi")) } }), device()];
  await trade(laptop.store, laptop.synced, online.send);
  await trade(phone.store, phone.synced, online.send);
  laptop.store.setItem("chats", JSON.stringify({ nami: chat(message(1, "hi"), message(3, "from the laptop")) }));
  phone.store.setItem("chats", JSON.stringify({ nami: chat(message(1, "hi"), message(2, "from the phone")) }));
  await trade(laptop.store, laptop.synced, online.send);
  await trade(phone.store, phone.synced, online.send);
  await trade(laptop.store, laptop.synced, online.send);
  for (const { store } of [laptop, phone]) {
    assert.deepEqual(store.read("chats").nami.log.map((m) => m.text), ["hi", "from the phone", "from the laptop"]);
  }
});

test("news waits while the person is busy and is not lost", async () => {
  const online = server();
  const [laptop, phone] = [device({ chats: { a: chat(message(1, "one")) } }), device({ chats: {} })];
  await trade(laptop.store, laptop.synced, online.send);
  phone.store.setItem("chats", JSON.stringify({ b: chat(message(2, "two")) }));
  assert.equal(await trade(phone.store, phone.synced, online.send, () => false), "later");
  assert.deepEqual(Object.keys(phone.store.read("chats")), ["b"]);
  assert.ok(online.rows.has("chats/b"));
  assert.equal(await trade(phone.store, phone.synced, online.send), "changed");
  assert.deepEqual(Object.keys(phone.store.read("chats")).sort(), ["a", "b"]);
});

test("what is written while a request is out is kept", async () => {
  const online = server();
  const [laptop, phone] = [device({ chats: { a: chat(message(1, "one")) } }), device()];
  await trade(laptop.store, laptop.synced, online.send);
  const slow = async (body) => {
    const answer = await online.send(body);
    if (!phone.store.getItem("chats")) phone.store.setItem("chats", JSON.stringify({ a: chat(message(2, "two")) }));
    return answer;
  };
  await trade(phone.store, phone.synced, slow);
  assert.equal(phone.store.read("chats").a.log.length, 2);
  assert.equal(JSON.parse(online.rows.get("chats/a").value).log.length, 2);
});

test("a new database gets everything, and nothing on a device is lost", async () => {
  const known = (id) => {
    const one = server();
    return { ...one, send: async (body) => (body.id === id ? one.send(body) : { other: id }) };
  };
  const [old, fresh] = [known("old"), known("fresh")];
  const phone = device({ chats: { a: chat(message(1, "hi")), p: chat(message(5, "phone")) }, theme: "dark" });
  const laptop = device({ chats: { a: chat(message(1, "hi"), message(2, "laptop")) } });
  let moves = 0;
  const go = (one, to) => trade(one.store, one.synced, to.send, undefined, undefined, undefined, () => (moves += 1));
  await go(phone, old);
  await go(phone, old);
  assert.equal(moves, 1);
  await go(laptop, fresh);
  await go(phone, fresh);
  await go(laptop, fresh);
  for (const { store } of [phone, laptop]) {
    const { a, p } = store.read("chats");
    assert.deepEqual([a.log.length, p.log.length], [2, 1]);
  }
  assert.equal(fresh.rows.get("theme").value, "dark");
});

test("deleting a chat or a setting reaches the other device", async () => {
  const online = server();
  const [laptop, phone] = [device({ chats: { a: chat(message(1, "x")), b: chat() }, theme: "dark" }), device()];
  await trade(laptop.store, laptop.synced, online.send);
  await trade(phone.store, phone.synced, online.send);
  phone.store.setItem("chats", JSON.stringify({ b: chat() }));
  phone.store.removeItem("theme");
  await trade(phone.store, phone.synced, online.send);
  await trade(laptop.store, laptop.synced, online.send);
  assert.deepEqual(Object.keys(laptop.store.read("chats")), ["b"]);
  assert.equal(laptop.store.getItem("theme"), null);
});

test("a lost or damaged list never deletes what is online", async () => {
  const online = server();
  const laptop = device({ chats: { a: chat(message(1, "x")) }, groups: [{ id: "g" }] });
  await trade(laptop.store, laptop.synced, online.send);
  laptop.store.setItem("chats", "{broken");
  laptop.store.removeItem("groups");
  assert.deepEqual(changes(laptop.store, laptop.synced), []);
});

test("changes to both sides are combined, not picked", () => {
  const both = (name, a, b) => JSON.parse(combine(name, JSON.stringify(a), JSON.stringify(b)));
  assert.deepEqual(both("groups", [{ id: "a" }], [{ id: "b" }]).map((g) => g.id), ["a", "b"]);
  assert.equal(both("bonds/x", { seen: 5, level: 3 }, { seen: 2, level: 4 }).level, 3);
  assert.equal(both("bonds/x", { seen: 5, level: 3 }, { seen: 2, level: 4 }).best, 4);
  const shelf = both("rewards/x", { opened: 2, cards: [{ level: 1 }, { level: 2 }] }, { opened: 1, cards: [{ level: 1 }], powers: [{ at: 1 }] });
  assert.deepEqual([shelf.opened, shelf.cards.length, shelf.powers.length], [2, 2, 1]);
  assert.equal(both("chats/x", chat(message(1, "", { deleted: true })), chat(message(1, "secret"))).log[0].text, "");
  assert.equal(combine("theme", "dark", "light"), "light");
  assert.equal(combine("chats/x", null, "{}"), "{}");
  assert.equal(combine("chats/x", "{}", null), "{}");
});

test("requests stay under the size the server takes", () => {
  const big = { name: "chats/a", value: "é".repeat(1_000_000) };
  assert.equal(batch([big, big]).length, 1);
  assert.equal(batch([{ name: "x", value: "é".repeat(9_000_000) }]).length, 1);
  assert.equal(batch([{ name: "x", value: null }, { name: "y", value: "1" }]).length, 2);
});

test("names from the app itself cannot break a list", () => {
  const store = browser();
  put(store, new Map([["chats/a/b", "{}"], ["theme", "dark"]]));
  assert.deepEqual([...parts(store).keys()], ["chats/a/b", "theme"]);
  assert.notEqual(fingerprint("a"), fingerprint("b"));
});

test("sending from the computer keeps its chats, also those the phone has opened already", async () => {
  const online = server();
  const bond = (talks, level, ...notes) => ({ talks, level, best: level, seen: 100 - talks, notes: notes.map((text, at) => ({ at, text })) });
  const phone = device({
    chats: { nami: { log: [], unread: 0 }, robin: chat(message(5, "from the phone")) },
    bonds: { robin: bond(1, 1, "Rides the metro") },
    theme: "dark",
  });
  await trade(phone.store, phone.synced, online.send);
  const saved = {
    chats: { nami: chat(message(1, "old")), robin: chat(message(2, "older")), zoro: chat(message(3, "new")) },
    bonds: { robin: bond(9, 4, "Likes books") },
    theme: "light",
    "my-name": "Parth",
  };
  const laptop = browser(saved);
  const send = () => trade(copyOf(laptop), { rev: 0, items: {} }, online.send, () => true, join);
  await send();
  assert.deepEqual(laptop.read("chats"), saved.chats);
  const check = async () => {
    await trade(phone.store, phone.synced, online.send);
    const chats = phone.store.read("chats");
    const texts = Object.fromEntries(Object.entries(chats).map(([id, { log }]) => [id, log.map((m) => m.text)]));
    assert.deepEqual(texts, { nami: ["old"], robin: ["older", "from the phone"], zoro: ["new"] });
    const { level, notes } = phone.store.read("bonds").robin;
    assert.deepEqual([level, notes.map((n) => n.text).sort()], [4, ["Likes books", "Rides the metro"]]);
    assert.equal(phone.store.getItem("theme"), "dark");
    assert.equal(phone.store.getItem("my-name"), "Parth");
  };
  await check();
  await send(); // pressing it again changes nothing
  await check();
});

test("an answer that got lost is not news", async () => {
  const online = server();
  const phone = device({ chats: { nami: chat(message(1, "hi")) } });
  await trade(phone.store, phone.synced, online.send);
  phone.store.setItem("chats", JSON.stringify({ nami: chat(message(1, "hi"), message(2, "two")) }));
  const lost = async (body) => {
    await online.send(body);
    throw new Error("lost");
  };
  await assert.rejects(trade(phone.store, phone.synced, lost));
  assert.equal(await trade(phone.store, phone.synced, online.send), "same");
  assert.deepEqual(changes(phone.store, phone.synced), []);
});

test("the open app is told what changed, once it is in place", async () => {
  const online = server();
  const laptop = device({ chats: { nami: chat(message(1, "hi")) }, theme: "dark" });
  await trade(laptop.store, laptop.synced, online.send);
  const phone = device();
  const told = [];
  const taken = (values) => told.push([[...values.keys()].sort(), phone.store.getItem("theme")]);
  await trade(phone.store, phone.synced, online.send, () => true, combine, taken);
  await trade(phone.store, phone.synced, online.send, () => true, combine, taken);
  assert.deepEqual(told, [[["chats/nami", "theme"], "dark"]]);
});

test("a sync goes on where it was, unless the repository is another one or went back", () => {
  const mark = { id: "a", rev: 5, items: { theme: [5, "x"] }, at: 1 };
  assert.equal(markFor({ id: "a", rev: 7 }, mark).known, true);
  for (const there of [{ id: "b", rev: 7 }, { id: "a", rev: 4 }]) assert.deepEqual(markFor(there, mark), { rev: 0, items: {}, known: false });
  assert.equal(markFor({ id: "a", rev: 7 }, null).known, false);
});

test("the daily sync waits a day and never starts by itself before the first one", () => {
  const hour = 3_600_000;
  assert.equal(isDue(null, 50 * hour), false);
  assert.equal(isDue({ at: hour }, 24 * hour), false);
  assert.equal(isDue({ at: hour }, 25 * hour), true);
  assert.equal(isDue({ at: 9 * hour }, hour), true); // the clock was wrong
});
