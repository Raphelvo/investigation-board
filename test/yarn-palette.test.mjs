// Yarn color palette: recolor / remove, auto-hide, and right-click on a string.
import { test, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, addNote, pixiEvent, flush, MODULE_ID } from "./helpers.mjs";

let palette, cm, state;
before(async () => {
  await boot();
  palette = await import("../scripts/apps/yarn-palette.js");
  cm = await import("../scripts/canvas/connection-manager.js");
  state = (await import("../scripts/state.js")).InvestigationBoardState;
});
beforeEach(() => {
  palette.closeYarnPalette();
  freshBoard();
  state.isActive = true;
  cm.bindGlobalConnectionInteractions();
});

/** Two notes side by side with a red string from a to b. */
async function linkedPair() {
  const b = await addNote({ x: 700, y: 100 });
  const a = await addNote({ x: 100, y: 100, flags: { connections: [{ targetId: b.document.id, color: "#ff0000", width: 3 }] } });
  return { a, b };
}
const nextTimer = () => new Promise((r) => setTimeout(r, 5));
const paletteEl = () => document.querySelector(".ib-yarn-palette");
const connections = (p) => p.document.flags[MODULE_ID].connections;

test("clicking a swatch recolors that string and closes the palette", async () => {
  const { a, b } = await linkedPair();
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id, clientX: 10, clientY: 10 });
  const swatches = paletteEl().querySelectorAll(".ib-yarn-swatch");
  assert.ok(swatches.length >= 8);
  swatches[4].click();
  await flush();
  assert.equal(paletteEl(), null);
  assert.equal(connections(a)[0].color, "#1d4ed8");
  assert.equal(connections(a)[0].width, 3, "other fields kept");
});

test("the custom color input works too", async () => {
  const { a, b } = await linkedPair();
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  const input = paletteEl().querySelector(".ib-yarn-custom");
  assert.equal(input.value, "#ff0000", "starts at the current color");
  input.value = "#00ff88";
  input.dispatchEvent(new window.Event("change"));
  await flush();
  assert.equal(connections(a)[0].color, "#00ff88");
});

test("remove deletes only that string, and is offered only when asked", async () => {
  const { a, b } = await linkedPair();
  const c = await addNote({ x: 100, y: 600 });
  a.document.flags[MODULE_ID].connections.push({ targetId: c.document.id, color: "#00f" });
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  assert.equal(paletteEl().querySelector(".ib-yarn-remove"), null);
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id, allowRemove: true });
  paletteEl().querySelector(".ib-yarn-remove").click();
  await flush();
  assert.deepEqual(connections(a).map((x) => x.targetId), [c.document.id]);
});

test("only one palette at a time; Escape and outside clicks close it", async () => {
  const { a, b } = await linkedPair();
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  assert.equal(document.querySelectorAll(".ib-yarn-palette").length, 1);
  await nextTimer(); // close listeners arm on the next timer tick
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(paletteEl(), null);

  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  await nextTimer();
  document.body.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true }));
  assert.equal(paletteEl(), null);
});

test("the after-connect palette hides itself, unless hovered or picking a custom color", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { a, b } = await linkedPair();
    palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id, autoHide: true });
    mock.timers.tick(5000);
    assert.equal(paletteEl(), null, "hidden after 5 s");

    palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id, autoHide: true });
    paletteEl().dispatchEvent(new window.MouseEvent("pointerenter"));
    mock.timers.tick(10000);
    assert.ok(paletteEl(), "kept while hovered");

    paletteEl().querySelector(".ib-yarn-custom").click();
    paletteEl().dispatchEvent(new window.MouseEvent("pointerleave"));
    mock.timers.tick(10000);
    assert.ok(paletteEl(), "kept while the system color picker is open");
  } finally {
    mock.timers.reset();
  }
});

test("no palette for a string that no longer exists", async () => {
  const { a } = await linkedPair();
  palette.showYarnPalette({ sourceId: a.document.id, targetId: "gone" });
  assert.equal(paletteEl(), null);
});

// --- Right-click on a string ---------------------------------------------------

/** Right-click (down + click) on the stage at (x, y), optionally after a drag. */
function rightClick(x, y, { dragTo } = {}) {
  canvas.stage.emit("rightdown", pixiEvent(x, y));
  const up = dragTo ? pixiEvent(dragTo.x, dragTo.y) : pixiEvent(x, y);
  canvas.stage.emit("rightclick", up);
  return up;
}

/** A point on the drawn yarn curve between a's and b's pins (t = 0.5). */
function midCurve(a, b) {
  const p0 = a._getPinPosition(), p1 = b._getPinPosition();
  const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  // same control point as drawYarnLine (wobble ≤ 10 px is within the hit tolerance)
  const cx = (p0.x + p1.x) / 2 + (p1.x - p0.x) * 0.05;
  const cy = (p0.y + p1.y) / 2 + dist * 0.15;
  return { x: 0.25 * p0.x + 0.5 * cx + 0.25 * p1.x, y: 0.25 * p0.y + 0.5 * cy + 0.25 * p1.y };
}

test("right-click on a yarn string opens the palette with remove", async () => {
  const { a, b } = await linkedPair();
  const pt = midCurve(a, b);
  const ev = rightClick(pt.x, pt.y);
  assert.ok(ev.stopped, "event consumed");
  assert.ok(paletteEl(), "palette shown");
  assert.ok(paletteEl().querySelector(".ib-yarn-remove"), "remove offered");
});

test("right-click away from strings, on a note, or after a pan does nothing", async () => {
  const { a, b } = await linkedPair();
  rightClick(400, 900);
  assert.equal(paletteEl(), null, "empty canvas");
  rightClick(150, 150);
  assert.equal(paletteEl(), null, "on a note");
  const pt = midCurve(a, b);
  rightClick(pt.x, pt.y, { dragTo: { x: pt.x + 40, y: pt.y } });
  assert.equal(paletteEl(), null, "after a right-drag pan");
});

test("right-click does nothing outside board mode", async () => {
  const { a, b } = await linkedPair();
  state.isActive = false;
  const pt = midCurve(a, b);
  rightClick(pt.x, pt.y);
  assert.equal(paletteEl(), null);
});

test("right-click works on circuit-style lines too", async () => {
  await game.settings.set(MODULE_ID, "connectionLineStyle", "circuit");
  const { a, b } = await linkedPair();
  // circuit route leaves a's top anchor upward: a point just above it is on the line
  const top = a._getAnchorPosition("top");
  rightClick(top.x, top.y - 5);
  assert.ok(paletteEl(), "palette shown on a circuit line");
});
