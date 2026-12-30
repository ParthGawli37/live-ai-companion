import assert from "node:assert/strict";
import { test } from "node:test";

import { contents, sortOut, together } from "../src/companion/static/backup-file.js";
import { lock, unlock } from "../src/companion/static/locked.js";
import { makeZip, readZip } from "../src/companion/static/zip.js";

const browser = (saved = {}) => {
  const all = new Map(Object.entries(saved).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return { getItem: (name) => all.get(name) ?? null };
};
const ID = "0c5a1b52-8f5e-4a53-9f0e-0d6c4f1d2a3b";
const chat = (...texts) => ({ log: texts.map((text, i) => ({ role: "user", text, at: i + 1 })) });
const phone = browser({ chats: { holmes: chat("Hi", "नमस्ते"), "odd *name/": chat("x") }, theme: "dark", secret: "key" });
const made = (store = phone) => makeZip(contents(store, { folder: [["personalities/zed.toml", new Blob(["a"])], ["pictures/zed/library.json", new Blob(["{}"])], ["pictures/zed/a.jpg", new Blob(["b"])]], sounds: [[ID, new Blob(["sound"], { type: "audio/webm" })]], shared: [[ID, new Blob(["file"])]] }));

test("a backup holds everything and comes back the same", async () => {
  const found = await sortOut(await readZip(await made()));
  assert.deepEqual([...found.saved.keys()].sort(), ["chats/holmes", "chats/odd *name/", "theme"]);
  assert.equal(found.saved.get("theme"), "dark");
  assert.equal(JSON.parse(found.saved.get("chats/holmes")).log[1].text, "नमस्ते");
  assert.deepEqual(found.folder.map(([name]) => name), ["personalities/zed.toml", "pictures/zed/a.jpg", "pictures/zed/library.json"]);
  assert.equal(found.types[ID], "audio/webm");
  assert.equal(await (await found.sounds[0][1]()).text(), "sound");
  assert.equal(await (await found.shared[0][1]()).text(), "file");
});

test("bringing one in keeps the messages of both sides", async () => {
  const { saved } = await sortOut(await readZip(await made()));
  const here = browser({ chats: { holmes: { log: [{ role: "user", text: "Newer", at: 9 }] } }, theme: "light" });
  const values = together(here, saved);
  assert.deepEqual(JSON.parse(values.get("chats/holmes")).log.map((m) => m.text), ["Hi", "नमस्ते", "Newer"]);
  assert.ok(!values.has("theme"));
  assert.equal(together(phone, saved).size, 0);
});

test("other files are refused in plain words", async () => {
  await assert.rejects(readZip(new Blob(["not a zip"])), /not a backup file/);
  await assert.rejects(readZip(await made()).then(async (files) => (files.delete("about.json"), sortOut(files))), /not a TalkVerse backup/);
  const newer = await makeZip([["about.json", new Blob(['{"app":"TalkVerse","format":2}'])]]);
  await assert.rejects(readZip(newer).then(sortOut), /newer TalkVerse/);
});

test("a damaged file is noticed", async () => {
  const bytes = new Uint8Array(await (await makeZip([["a", new Blob(["hello"])]])).arrayBuffer());
  bytes[32] ^= 1;
  await assert.rejects((await readZip(new Blob([bytes]))).get("a")(), /damaged/);
});

test("Python reads and writes the same files, squeezed and in a folder like GitHub's", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, readFileSync, writeFileSync } = await import("node:fs");
  const folder = mkdtempSync("/tmp/zip-");
  writeFileSync(`${folder}/a.zip`, new Uint8Array(await (await made()).arrayBuffer()));
  execFileSync("python3", ["-c", `
import sys, zipfile
a = zipfile.ZipFile(sys.argv[1] + "/a.zip")
assert a.testzip() is None
with zipfile.ZipFile(sys.argv[1] + "/b.zip", "w", zipfile.ZIP_DEFLATED) as b:
    for n in a.namelist(): b.writestr("repo-main/" + n, a.read(n))
`, folder]);
  const found = await sortOut(await readZip(new Blob([readFileSync(`${folder}/b.zip`)])));
  assert.equal(JSON.parse(found.saved.get("chats/holmes")).log.length, 2);
});

test("the keys in a setup file only open with the password", async () => {
  const keys = { GROQ_API_KEY: "gsk_very_secret" };
  const zip = await makeZip(contents(phone, { folder: [], sounds: [], shared: [], keys: await lock(keys, "पासवर्ड 12") }));
  assert.ok(!(await zip.text()).includes("very_secret"));
  const found = await sortOut(await readZip(zip));
  assert.deepEqual(await unlock(found.keys, "पासवर्ड 12"), keys);
  assert.equal(await unlock(found.keys, "wrong password"), null);
  assert.equal(await unlock("broken", "x"), null);
  assert.equal((await sortOut(await readZip(await made()))).keys, "");
});
