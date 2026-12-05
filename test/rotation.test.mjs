// Pins and circuit anchors follow a rotated note.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, addNote } from "./helpers.mjs";

before(() => boot());
beforeEach(() => freshBoard());

const near = (a, b, msg) => {
  assert.ok(Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6, `${msg}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
};

test("an unrotated note keeps the original pin and anchor spots", async () => {
  const p = await addNote({ x: 100, y: 100, width: 200, height: 200 });
  near(p._getPinPosition(), { x: 200, y: 123 }, "pin");
  near(p._getAnchorPosition("right"), { x: 300, y: 200 }, "right anchor");
});

test("on a 90° note the pin moves to the side with the top edge", async () => {
  const p = await addNote({ x: 100, y: 100, width: 200, height: 200, rotation: 90 });
  // top-centre pin (200, 123) turned 90° clockwise around the centre (200, 200)
  near(p._getPinPosition(), { x: 277, y: 200 }, "pin");
  near(p._getAnchorPosition("top"), { x: 300, y: 200 }, "top anchor");
  near(p._getAnchorPosition("left"), { x: 200, y: 100 }, "left anchor");
});

test("the pin offset stays in world space so Shift-dragging follows the cursor", async () => {
  const p = await addNote({ x: 100, y: 100, rotation: 90, flags: { pinOffsetX: 10, pinOffsetY: -5 } });
  near(p._getPinPosition(), { x: 287, y: 195 }, "pin with offset");
});

test("a drag preview position is rotated around the previewed centre", async () => {
  const p = await addNote({ x: 100, y: 100, width: 200, height: 200, rotation: 180 });
  near(p._getPinPosition(0, 0), { x: 100, y: 177 }, "pin at preview position");
});

test("pin notes stay centred whatever the rotation", async () => {
  const p = await addNote({ type: "pin", x: 100, y: 100, rotation: 33 });
  near(p._getPinPosition(), { x: 120, y: 120 }, "pin note");
  near(p._getAnchorPosition("left"), { x: 120, y: 120 }, "pin note anchor");
});
