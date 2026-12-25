import assert from "node:assert/strict";
import test from "node:test";
import { placed, start, zoomed } from "../src/companion/static/picture.js";

const tall = { width: 1000, height: 2000 };

test("a picture always covers the whole square", () => {
  assert.deepEqual(start(tall, 200), { x: 0, y: -50, width: 200, height: 400, zoom: 1 });
  assert.equal(placed(tall, { x: 90, y: 90, zoom: 1 }, 200).y, 0);
  assert.equal(placed(tall, { x: -900, y: -900, zoom: 1 }, 200).y, -200);
  const wide = placed({ width: 50, height: 25 }, { x: -900, y: 5, zoom: 2 }, 200);
  assert.deepEqual([wide.x, wide.y], [-600, 0]);
});

test("zooming keeps the point under it still, within limits", () => {
  const before = start(tall, 200);
  const after = zoomed(tall, before, 2, { x: 100, y: 100 }, 200);
  const part = ({ x, width }) => (100 - x) / width;
  assert.equal(part(after), part(before));
  assert.equal(zoomed(tall, before, 99, undefined, 200).zoom, 6);
  assert.deepEqual(zoomed(tall, after, 0.1, { x: 100, y: 100 }, 200), before);
});
