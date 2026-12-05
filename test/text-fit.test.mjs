// Text auto-fit and grow-to-fit. The mock measures text as 0.6 × fontSize per
// character and 1.4 × fontSize per line (see foundry-mock.mjs).
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, MODULE_ID } from "./helpers.mjs";

let h;
before(async () => {
  await boot();
  h = await import("../scripts/utils/helpers.js");
});
beforeEach(() => freshBoard());

test("getNoteTextArea: photo uses its caption strip, others the body", () => {
  assert.deepEqual(h.getNoteTextArea("sticky", 200, 200), { width: 180, height: 150 });
  const photo = h.getNoteTextArea("photo", 225, 290);
  assert.equal(photo.width, 205);
  assert.ok(Math.abs(photo.height - 290 * 0.17) < 1e-9);
  // never below a minimum, even for tiny notes
  assert.deepEqual(h.getNoteTextArea("sticky", 10, 10), { width: 20, height: 24 });
});

test("computeNoteFontSize follows settings width, per-note size and Caveat boost", () => {
  assert.equal(h.computeNoteFontSize("sticky", "Arial", 16), 16);
  assert.equal(h.computeNoteFontSize("sticky", "Arial", undefined), game.settings.get(MODULE_ID, "baseFontSize"));
  assert.equal(h.computeNoteFontSize("sticky", "Caveat", 10), 16);           // ×1.6
  assert.equal(h.computeNoteFontSize("index", "Arial", undefined), 27);      // 600/200 × 9
  game.settings.set(MODULE_ID, "stickyNoteWidth", 400);
  assert.equal(h.computeNoteFontSize("sticky", "Arial", 16), 32);
});

const style = (fontSize) => new PIXI.TextStyle({ fontSize, wordWrapWidth: 0 });
const area = { width: 180, height: 150 };

test("fitTextToArea keeps short text at full size", () => {
  assert.deepEqual(h.fitTextToArea("Hello", style(16), area, 6.4), { text: "Hello", fontSize: 16 });
});

test("fitTextToArea shrinks long text instead of cutting it", () => {
  const text = "x".repeat(400);
  const r = h.fitTextToArea(text, style(16), area, 6.4);
  assert.equal(r.text, text);
  assert.ok(r.fontSize < 16 && r.fontSize >= 6.4);
  const m = PIXI.TextMetrics.measureText(text, new PIXI.TextStyle({ fontSize: r.fontSize, wordWrapWidth: area.width }));
  assert.ok(m.height <= area.height, "fitted text overflows");
});

test("fitTextToArea cuts with an ellipsis only below the minimum size", () => {
  const r = h.fitTextToArea("x".repeat(5000), style(16), area, 6.4);
  assert.equal(r.fontSize, 6.4);
  assert.ok(r.text.endsWith("…"));
  assert.ok(r.text.length < 5000);
});

test("fitTextToArea does not mutate the style it is given", () => {
  const s = style(16);
  h.fitTextToArea("x".repeat(400), s, area, 6.4);
  assert.equal(s.fontSize, 16);
});

test("sizeToFitText: null when the text already fits", () => {
  assert.equal(h.sizeToFitText("sticky", "short", "Arial", 16, 200, 200, 800), null);
  assert.equal(h.sizeToFitText("sticky", "", "Arial", 16, 200, 200, 800), null);
});

test("sizeToFitText grows proportionally until the text fits", () => {
  const r = h.sizeToFitText("sticky", "x".repeat(200), "Arial", 16, 200, 200, 800);
  assert.ok(r.width > 200 && r.width <= 800);
  assert.equal(r.width, r.height, "aspect ratio kept");
  const a = h.getNoteTextArea("sticky", r.width, r.height);
  const m = PIXI.TextMetrics.measureText("x".repeat(200), new PIXI.TextStyle({ fontSize: 16, wordWrapWidth: a.width }));
  assert.ok(m.height <= a.height);
});

test("sizeToFitText stops at the maximum width", () => {
  const r = h.sizeToFitText("sticky", "x".repeat(50000), "Arial", 16, 200, 300, 800);
  assert.equal(r.width, 800);
  assert.equal(r.height, 1200);
});
