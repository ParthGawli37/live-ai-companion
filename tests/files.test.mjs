import assert from "node:assert/strict";
import { test } from "node:test";

import { cannotSee, fileForModel, fileLine, kindOf, passages, sizeOf, splitShared, takeShared, toTakeIn } from "../src/companion/static/files.js";
import { copyOf, unsend } from "../src/companion/static/messages.js";
import { forModel, preview } from "../src/companion/static/voice.js";

test("a line can ask for a picture or a document", () => {
  assert.deepEqual(takeShared("[picture] a cat on a wall"), { kind: "picture", name: "AI picture.jpg", about: "a cat on a wall" });
  assert.equal(takeShared("[Picture: a cat] at night").about, "a cat. at night");
  assert.deepEqual(takeShared("[file goa trip.pdf] two days"), { kind: "document", name: "goa trip.pdf", about: "two days" });
  assert.equal(takeShared("[file: list.xlsx]").about, "");
  for (const line of ["hello", "[react 😂] ok", "[voice] hi", "see [file a.pdf]", "[pictures of us]"]) assert.equal(takeShared(line), null);
});

test("words before a file stay a message of their own", () => {
  assert.deepEqual(splitShared("here [file a.pdf] a plan"), ["here", "[file a.pdf] a plan"]);
  assert.deepEqual(splitShared("[picture] a cat"), ["[picture] a cat"]);
  assert.deepEqual(splitShared("```\nx [file a.txt]\n```"), ["```\nx [file a.txt]\n```"]);
  assert.deepEqual(splitShared(""), [""]);
});

test("the model reads what a file is and what went wrong", () => {
  const photo = { role: "user", text: "nice?", file: { kind: "picture", name: "a.jpg", seen: "A dog." } };
  assert.equal(forModel(photo), "(I sent a picture. It shows: A dog.) nice?");
  const broken = { role: "user", text: "", file: { kind: "document", name: "a.pdf", unread: "It has a password." } };
  assert.equal(forModel(broken), '(I sent the document "a.pdf", but you could not open it: It has a password.)');
  const theirs = { role: "assistant", text: "", file: { id: "1", kind: "document", name: "a.pdf", about: "a plan" } };
  assert.equal(fileForModel(theirs), "[file a.pdf] a plan");
  assert.equal(fileForModel({ ...theirs, file: { ...theirs.file, id: undefined } }), "[file a.pdf] a plan (not delivered)");
});

test("files show in the chat list, are copied and are unsent", () => {
  const message = { role: "assistant", at: 1, text: "", file: { id: "1", kind: "document", name: "my_file_v2.pdf" } };
  assert.equal(preview(message), "📄 my_file_v2.pdf");
  assert.equal(fileLine({ text: "look", file: { kind: "picture" } }), "📷 look");
  assert.deepEqual(copyOf(message), { text: "", file: message.file, forwarded: true });
  unsend(message);
  assert.equal(message.file, undefined);
});

test("kinds and sizes", () => {
  assert.equal(kindOf("a.MP4"), "video");
  assert.equal(kindOf("a.pdf", "video/mp4"), "document");
  assert.equal(kindOf("noending"), "document");
  assert.equal(sizeOf(4_000_000), "4 MB");
  assert.equal(sizeOf(1_250_000), "1.3 MB");
});

test("a long document is cut to its start and what the question is about", () => {
  const filler = Array.from({ length: 300 }, (_, i) => `Line ${i} says nothing of note about the weather today.`);
  filler[0] = "Rental contract for the flat.";
  filler[210] = "The deposit is 45000 rupees.";
  const text = filler.join("\n");
  const cut = passages(text, "how much is the deposit?", 3000);
  assert.ok(cut.length <= 3000);
  assert.match(cut, /^Rental contract/);
  assert.match(cut, /deposit is 45000/);
  assert.match(cut, /\[…\]/);
  assert.equal(passages("short", "x", 100), "short");
  const all = passages(text, "", 3000); // a summary needs pieces from the end too
  assert.ok(all.length <= 3000);
  assert.match(all, /Line 2\d\d /);
});

test("a picture nobody has seen is never something to guess about", () => {
  for (const file of [{ kind: "picture", name: "a.jpg" }, { kind: "picture", name: "a.jpg", unread: "Groq: free limit reached." }]) {
    const read = forModel({ role: "user", text: "me", file });
    assert.match(read, /You have not seen it .*never guess\)$/);
    assert.doesNotMatch(read, /Groq/);
  }
});

test("a picture that was not seen is looked at again, but not forever", () => {
  const photo = (more) => ({ role: "user", text: "", file: { id: "1", kind: "picture", ...more } });
  const reply = { role: "assistant", text: "nice" };
  const interrupted = photo();
  assert.deepEqual(toTakeIn([interrupted, reply, { role: "user", text: "well?" }]), [interrupted]);
  assert.equal(toTakeIn([photo({ unread: "x", tries: 1 }), reply]).length, 1);
  assert.equal(toTakeIn([photo({ unread: "x", tries: 3 }), reply]).length, 0);
  assert.equal(toTakeIn([photo({ seen: "A dog." }), reply]).length, 0);
  assert.equal(toTakeIn([photo(), ...Array(30).fill(reply)]).length, 0);
  assert.equal(toTakeIn([reply, photo({ unread: "x", tries: 9 })]).length, 1);
});

test("what they say about an unseen picture says that it is unseen", () => {
  for (const roll of [0, 0.3, 0.6, 0.99]) assert.match(cannotSee(roll), /can't see|isn't opening|can't open|didn't come through/);
});
