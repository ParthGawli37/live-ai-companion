import assert from "node:assert/strict";
import { test } from "node:test";

import { closePiece, makeCode, openPiece, pairFrom, readCode } from "../src/companion/static/wifi-lock.js";

test("the code brings the end of the address along, however it is typed", () => {
  for (const address of ["192.168.0.1", "192.168.1.23", "10.4.255.255", "172.16.0.0"]) {
    const code = makeCode(address);
    assert.match(code, /^([2-9A-HJKMNP-Z]{4}-){3}[2-9A-HJKMNP-Z]{4}$/);
    const read = readCode(` ${code.toLowerCase().replaceAll("-", " ")} `);
    assert.deepEqual(read, { code, end: address.split(".").slice(2).join(".") });
  }
  assert.notEqual(makeCode("192.168.1.2").slice(5), makeCode("192.168.1.2").slice(5));
  for (const wrong of ["", "ABCD", "ZZZZ-2222-2222-2222", "2222-2222-2222-222!"]) assert.equal(readCode(wrong), null);
});

test("both sides make the same pair, and only they can open what is sent", async () => {
  const code = makeCode("192.168.1.23");
  const [a, b, other] = await Promise.all([pairFrom(code), pairFrom(readCode(code).code), pairFrom(makeCode("192.168.1.23"))]);
  assert.equal(a.secret, b.secret);
  assert.match(a.secret, /^[0-9a-f]{64}$/);
  assert.notEqual(a.secret, other.secret);
  const where = ["phone", "1".repeat(32), 0, 2];
  const closed = await closePiece(a.lock, new Blob(["private words"]), ...where);
  assert.ok(!(await closed.text()).includes("private"));
  assert.equal(await (await openPiece(b.lock, closed, ...where)).text(), "private words");
  await assert.rejects(openPiece(other.lock, closed, ...where));
  for (const moved of [["computer", where[1], 0, 2], ["phone", "2".repeat(32), 0, 2], ["phone", where[1], 1, 2], ["phone", where[1], 0, 1]]) await assert.rejects(openPiece(b.lock, closed, ...moved));
});
