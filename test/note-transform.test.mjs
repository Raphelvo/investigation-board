// Live size/rotation previews (edit window sliders) and Alt + wheel.
import { test, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, addNote, wheel, flush } from "./helpers.mjs";

let ns, state;
before(async () => {
  await boot();
  ns = await import("../scripts/utils/note-size.js");
  state = (await import("../scripts/state.js")).InvestigationBoardState;
  ns.registerWheelResize();
});
beforeEach(() => {
  freshBoard();
  state.isActive = true;
});

test("a preview changes the note locally, without saving", async () => {
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 300, height: 300, rotation: 10 });
  assert.equal(p.document.shape.width, 300);
  assert.equal(p.document.rotation, 10);
  assert.equal(p.document.updates.length, 0, "nothing saved yet");
  assert.ok(p.refreshCount > 0, "note redrawn");
  assert.deepEqual(ns.originalNoteTransform(p), { width: 200, height: 200, x: 100, y: 100, rotation: 0 });
});

test("several previews keep the very first original", async () => {
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 250, height: 250 });
  await ns.previewNoteTransform(p, { width: 400, height: 400 });
  assert.equal(ns.originalNoteTransform(p).width, 200);
});

test("revert puts everything back", async () => {
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 300, height: 300, x: 50, rotation: -20 });
  await ns.revertNoteTransform(p);
  assert.deepEqual(
    { w: p.document.shape.width, h: p.document.shape.height, x: p.document.x, r: p.document.rotation },
    { w: 200, h: 200, x: 100, r: 0 },
  );
  assert.equal(p._ibTransformOrig, undefined);
});

test("takePreviewUpdates returns only what changed and resets the local copy", async () => {
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 300, height: 300, rotation: 15 });
  const updates = await ns.takePreviewUpdates(p);
  assert.deepEqual(updates, { "shape.width": 300, "shape.height": 300, rotation: 15 });
  // local copy is back to the original, so a real update will carry a change
  assert.equal(p.document.shape.width, 200);
  assert.deepEqual(await ns.takePreviewUpdates(p), {}, "nothing left to take");
});

test("commit saves the previewed transform in one update", async () => {
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 260, height: 260, x: 70, y: 70 });
  await ns.commitNoteTransform(p);
  assert.equal(p.document.updates.length, 1);
  assert.deepEqual(p.document.updates[0], { "shape.width": 260, "shape.height": 260, x: 70, y: 70 });
  assert.equal(p.document.shape.width, 260);
});

test("commit without a real change saves nothing", async () => {
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 200, height: 200 });
  await ns.commitNoteTransform(p);
  assert.equal(p.document.updates.length, 0);
});

// --- Alt + wheel -----------------------------------------------------------

test("Alt + wheel up grows the note around its centre, then saves once", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const p = await addNote({ x: 100, y: 100, width: 200, height: 200 });
    const e = wheel({ x: 200, y: 200, deltaY: -100 });
    await flush();
    assert.ok(e.defaultPrevented, "canvas zoom prevented");
    assert.equal(p.document.shape.width, 220);
    assert.equal(p.document.x, 90, "centre kept");
    assert.equal(p.document.updates.length, 0, "not saved while scrolling");
    wheel({ x: 200, y: 200, deltaY: -100 });
    await flush();
    mock.timers.tick(400);
    await flush();
    assert.equal(p.document.updates.length, 1, "one save after the last step");
    assert.equal(p.document.updates[0]["shape.width"], 242);
  } finally {
    mock.timers.reset();
  }
});

test("Alt + wheel down shrinks, and size stays within 25 %–400 %", async () => {
  const p = await addNote({ width: 200, height: 200 });
  for (let i = 0; i < 40; i++) wheel({ x: 200, y: 200, deltaY: 100 });  // centre stays under the cursor
  await flush();
  assert.equal(p.document.shape.width, 50);
  for (let i = 0; i < 80; i++) {
    const { x, y } = p.document;
    wheel({ x: x + 5, y: y + 5, deltaY: -100 });
  }
  await flush();
  assert.equal(p.document.shape.width, 800);
});

test("Alt + Shift + wheel rotates by 5° (also with a horizontal wheel)", async () => {
  const p = await addNote({ width: 200, height: 200 });
  wheel({ x: 200, y: 200, deltaY: 100, shiftKey: true });
  await flush();
  assert.equal(p.document.rotation, 5);
  wheel({ x: 200, y: 200, deltaY: 0, deltaX: -100, shiftKey: true });
  wheel({ x: 200, y: 200, deltaY: 0, deltaX: -100, shiftKey: true });
  await flush();
  assert.equal(p.document.rotation, -5);
  assert.equal(p.document.shape.width, 200, "size unchanged");
});

test("the wheel leaves notes alone without Alt, outside board mode, on locked notes and on empty canvas", async () => {
  const p = await addNote({ width: 200, height: 200 });
  const e1 = wheel({ x: 200, y: 200, altKey: false });
  state.isActive = false;
  wheel({ x: 200, y: 200 });
  state.isActive = true;
  const e3 = wheel({ x: 2000, y: 2000 });
  const locked = await addNote({ x: 1000, y: 1000, locked: true });
  wheel({ x: 1100, y: 1100 });
  await flush();
  assert.equal(p.document.shape.width, 200);
  assert.equal(locked.document.shape.width, 200);
  assert.equal(e1.defaultPrevented, false, "normal zoom kept");
  assert.equal(e3.defaultPrevented, false, "normal zoom kept on empty canvas");
});

test("the wheel hit test respects rotation and picks the topmost note", async () => {
  // 45° tilted 200×200 note centred on (200, 200): its unrotated corner (105, 105) is outside
  const tilted = await addNote({ x: 100, y: 100, width: 200, height: 200, rotation: 45 });
  wheel({ x: 105, y: 105 });
  await flush();
  assert.equal(tilted.document.shape.width, 200);

  const below = await addNote({ x: 500, y: 100 });
  const above = await addNote({ x: 550, y: 150 });
  above.document.sort = 5;
  wheel({ x: 600, y: 200 });
  await flush();
  assert.equal(above.document.shape.width, 220);
  assert.equal(below.document.shape.width, 200);
});

test("pins can't be resized with the wheel", async () => {
  const pin = await addNote({ type: "pin", x: 100, y: 100 });
  const e = wheel({ x: 120, y: 120 });
  await flush();
  assert.equal(pin.document.shape.width, 40);
  assert.equal(e.defaultPrevented, false);
});
