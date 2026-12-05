// Tape on strings (text + arrow), hypothesis strings, focus mode, zones,
// timeline notes and stamps on every note.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, addNote, wheel, flush, MODULE_ID } from "./helpers.mjs";

let cm, focus, state, palette;
before(async () => {
  await boot();
  cm = await import("../scripts/canvas/connection-manager.js");
  focus = await import("../scripts/canvas/focus.js");
  palette = await import("../scripts/apps/yarn-palette.js");
  state = (await import("../scripts/state.js")).InvestigationBoardState;
  focus.registerFocus();
});
beforeEach(async () => {
  await focus.clearFocus();
  palette.closeYarnPalette();
  cm.cleanupConnectionLines();
  freshBoard();
  state.isActive = true;
});

/** Two notes, a → b, with the given connection fields. */
async function pair(fields = {}, { bx = 700, by = 100 } = {}) {
  const b = await addNote({ x: bx, y: by });
  const a = await addNote({ x: 100, y: 100, flags: { connections: [{ targetId: b.document.id, color: "#ff0000", width: 3, ...fields }] } });
  return { a, b, key: `${a.document.id}>${b.document.id}` };
}
const tapeOf = (key) => cm.getTapes().get(key);
const texts = (container) => container.children.filter((c) => c instanceof PIXI.Text);
const polygons = (container) => container.children.flatMap((c) => (c.calls ?? []).filter((x) => x[0] === "drawPolygon"));
const lineColors = (g) => new Set((g.calls ?? []).filter((c) => c[0] === "lineStyle").map((c) => c[2]));

// --- Tape -------------------------------------------------------------------

test("uprightAngle keeps text upright and reports the half turn", () => {
  const right = cm.uprightAngle(Math.PI / 6);
  assert.equal(right.flipped, false);
  assert.ok(Math.abs(right.angle - Math.PI / 6) < 1e-9);
  const left = cm.uprightAngle((170 * Math.PI) / 180);
  assert.equal(left.flipped, true);
  assert.ok(Math.abs(left.angle - (-10 * Math.PI) / 180) < 1e-9);
});

test("a yarn string's middle lies on its curve, direction source → target", async () => {
  const mid = cm.connectionMidpoint({ x: 0, y: 0 }, "top", { x: 400, y: 0 }, "top");
  assert.ok(Math.abs(mid.angle) < 1e-9);
  assert.ok(mid.x > 190 && mid.x < 230, `x ${mid.x}`);
  assert.ok(mid.y > 20, "string sags below the straight line");
});

test("a labelled string gets a tape with its text, at the middle, along the string", async () => {
  const { a, b, key } = await pair({ label: "brother of" });
  cm.drawAllConnectionLines();
  const tape = tapeOf(key);
  assert.ok(tape, "tape created");
  assert.deepEqual(texts(tape).map((t) => t.text), ["brother of"]);
  const mid = cm.connectionMidpoint(a._getPinPosition(), "top", b._getPinPosition(), "top");
  assert.ok(Math.abs(tape.position.x - mid.x) < 1e-6 && Math.abs(tape.position.y - mid.y) < 1e-6);
  assert.ok(Math.abs(tape.rotation - mid.angle) < 1e-9);
});

test("tapes are reused while unchanged, rebuilt on change, removed when emptied", async () => {
  const { a, key } = await pair({ label: "lied" });
  cm.drawAllConnectionLines();
  const first = tapeOf(key);
  const firstText = texts(first)[0];
  cm.drawAllConnectionLines();
  assert.equal(tapeOf(key), first);
  assert.equal(texts(first)[0], firstText, "text not rebuilt");

  a.document.flags[MODULE_ID].connections[0].label = "lied twice";
  cm.drawAllConnectionLines();
  assert.equal(texts(tapeOf(key))[0].text, "lied twice");

  a.document.flags[MODULE_ID].connections[0].label = "";
  cm.drawAllConnectionLines();
  assert.equal(tapeOf(key), undefined);
});

test("an arrow alone makes a short tape; its tip points along the string", async () => {
  // a (left) → b (right): forward points to the tape's right end
  const { key } = await pair({ arrow: "forward" });
  cm.drawAllConnectionLines();
  const tip = polygons(tapeOf(key)).at(-1)[1];
  assert.ok(tip[0] > 0, "points right");
  assert.equal(texts(tapeOf(key)).length, 0);
});

test("on a string going right to left the tape turns over and the arrow still points to the target", async () => {
  const { key } = await pair({ arrow: "forward" }, { bx: -600 });
  cm.drawAllConnectionLines();
  const tape = tapeOf(key);
  assert.ok(Math.abs(tape.rotation) < Math.PI / 2, "text upright");
  const tip = polygons(tape).at(-1)[1];
  assert.ok(tip[0] < 0, "arrow points left, towards the target");
});

test("both arrows: one at each end, pointing outwards", async () => {
  const { key } = await pair({ arrow: "both", label: "?" });
  cm.drawAllConnectionLines();
  const arrows = polygons(tapeOf(key)).slice(-2).map((p) => p[1][0]);
  assert.ok(arrows.some((x) => x > 0) && arrows.some((x) => x < 0));
});

// --- Hypothesis ---------------------------------------------------------------

test("a hypothesis string twists its second colour in; a normal one doesn't", async () => {
  const { a } = await pair({ hypothesis: true, color2: "#00ff00" });
  cm.drawAllConnectionLines();
  // yarn colours are darkened 15 %: #00ff00 → 0x00d900
  assert.ok(lineColors(cm.connectionLinesContainer).has(0x00d900), "second colour drawn");
  a.document.flags[MODULE_ID].connections[0].hypothesis = false;
  cm.drawAllConnectionLines();
  assert.equal(lineColors(cm.connectionLinesContainer).has(0x00d900), false);
});

test("a hypothesis without a chosen second colour uses the default", async () => {
  await pair({ hypothesis: true });
  cm.drawAllConnectionLines();
  // #f5f5f5 is light, darkened 25 %
  assert.ok(lineColors(cm.connectionLinesContainer).has(foundry.utils.Color.multiplyScalar(0xf5f5f5, 0.75)));
});

test("circuit lines show hypotheses as dashes of the second colour", async () => {
  await game.settings.set(MODULE_ID, "connectionLineStyle", "circuit");
  await pair({ hypothesis: true, color2: "#00ff00" });
  cm.drawAllConnectionLines();
  assert.ok(lineColors(cm.connectionLinesContainer).has(0x00ff00));
});

test("the palette edits tape text, arrow and hypothesis", async () => {
  const { a, b } = await pair();
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  const el = document.querySelector(".ib-yarn-palette");
  const conn = () => a.document.flags[MODULE_ID].connections[0];

  const label = el.querySelector(".ib-yarn-label");
  label.value = "  paid  ";
  label.dispatchEvent(new window.Event("change"));
  await flush();
  assert.equal(conn().label, "paid");

  const arrow = el.querySelector(".ib-yarn-arrow");
  for (const expected of ["forward", "back", "both", "none"]) {
    arrow.click();
    await flush();
    assert.equal(conn().arrow, expected);
  }

  el.querySelector(".ib-yarn-hypothesis").click();
  await flush();
  assert.equal(conn().hypothesis, true);
  assert.equal(el.querySelector(".ib-yarn-color2").hidden, false);
  const c2 = el.querySelector(".ib-yarn-color2");
  c2.value = "#123456";
  c2.dispatchEvent(new window.Event("change"));
  await flush();
  assert.equal(conn().color2, "#123456");
  assert.equal(conn().color, "#ff0000", "main colour untouched");
});

test("Enter in the tape text saves and closes; typing doesn't reach board shortcuts", async () => {
  const { a, b } = await pair();
  palette.showYarnPalette({ sourceId: a.document.id, targetId: b.document.id });
  const label = document.querySelector(".ib-yarn-label");
  let leaked = false;
  const spy = () => { leaked = true; };
  document.addEventListener("keydown", spy);
  label.value = "alibi";
  label.dispatchEvent(new window.KeyboardEvent("keydown", { key: "f", bubbles: true }));
  label.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  document.removeEventListener("keydown", spy);
  await flush(); await flush();
  assert.equal(leaked, false);
  assert.equal(a.document.flags[MODULE_ID].connections[0].label, "alibi");
  assert.equal(document.querySelector(".ib-yarn-palette"), null);
});

// --- Focus --------------------------------------------------------------------

/** A — B — C — D, strings stored in mixed directions, plus a lone E. */
async function chain() {
  const d = await addNote({ x: 900 });
  const c = await addNote({ x: 600, flags: { connections: [{ targetId: d.document.id }] } });
  const b = await addNote({ x: 300 });
  const a = await addNote({ x: 0, flags: { connections: [{ targetId: b.document.id }] } });
  b.document.flags[MODULE_ID].connections = [{ targetId: c.document.id }];
  const e = await addNote({ x: 0, y: 800 });
  return { a, b, c, d, e };
}
const ids = (...ps) => new Set(ps.map((p) => p.document.id));

test("focus ranks follow strings both ways, one step per rank", async () => {
  const { a, b, c, d } = await chain();
  assert.deepEqual(focus.computeFocusSet(b.document.id, 0), ids(b));
  assert.deepEqual(focus.computeFocusSet(b.document.id, 1), ids(a, b, c));
  assert.deepEqual(focus.computeFocusSet(b.document.id, 2), ids(a, b, c, d));
  assert.deepEqual(focus.computeFocusSet(a.document.id, 1), ids(a, b));
});

test("outside the focus, notes, pins and strings fade", async () => {
  const { a, b, c, d, e } = await chain();
  await focus.setFocus(b.document.id, 1);
  for (const p of [a, b, c]) assert.equal(p._getTargetAlpha(), 1);
  for (const p of [d, e]) assert.equal(p._getTargetAlpha(), focus.DIM_ALPHA);
  assert.equal(focus.isConnectionDimmed(b.document.id, c.document.id), false);
  assert.equal(focus.isConnectionDimmed(c.document.id, d.document.id), true);
  cm.drawAllConnectionLines();
  const dim = cm.connectionLinesContainer._ibDimLines;
  assert.equal(dim.alpha, focus.DIM_ALPHA);
  assert.ok((dim.calls ?? []).length > 0, "the c → d string is drawn faded");
});

test("Ctrl + wheel adds or removes a rank (0 to 10) and shows it on the banner", async () => {
  const { b, d } = await chain();
  await focus.setFocus(b.document.id, 1);
  assert.match(document.getElementById("ib-focus-banner").textContent, /rank 1/);
  const up = new window.MouseEvent("wheel", { ctrlKey: true, bubbles: true, cancelable: true });
  Object.defineProperty(up, "deltaY", { value: -100 });
  canvas.app.view.dispatchEvent(up);
  await flush(); await flush();
  assert.ok(up.defaultPrevented);
  assert.equal(focus.getFocus().rank, 2);
  assert.equal(d._getTargetAlpha(), 1, "rank 2 reaches D");
  assert.match(document.getElementById("ib-focus-banner").textContent, /rank 2/);
  for (let i = 0; i < 20; i++) await focus.changeFocusRank(-1);
  assert.equal(focus.getFocus().rank, 0);
  for (let i = 0; i < 20; i++) await focus.changeFocusRank(1);
  assert.equal(focus.getFocus().rank, focus.MAX_RANK);
});

test("without focus, Ctrl + wheel is left to Foundry", async () => {
  await chain();
  const ev = new window.MouseEvent("wheel", { ctrlKey: true, bubbles: true, cancelable: true });
  Object.defineProperty(ev, "deltaY", { value: -100 });
  canvas.app.view.dispatchEvent(ev);
  assert.equal(ev.defaultPrevented, false);
});

test("leaving focus restores everything; deleting the focused note leaves it", async () => {
  const { b, e } = await chain();
  await focus.setFocus(b.document.id, 0);
  await focus.clearFocus();
  assert.equal(e._getTargetAlpha(), 1);
  assert.equal(document.getElementById("ib-focus-banner"), null);

  await focus.setFocus(b.document.id, 0);
  await Hooks.callAll("deleteDrawing", b.document);
  await flush();
  assert.equal(focus.isFocusActive(), false);
});

test("F focuses the note under the cursor, F again leaves", async () => {
  const { b } = await chain();
  canvas.drawings.hover = b;
  assert.equal(focus.toggleFocusOnHovered(), true);
  assert.equal(focus.getFocus().id, b.document.id);
  focus.toggleFocusOnHovered();
  await flush();
  assert.equal(focus.isFocusActive(), false);
});

// --- Context menu, zones, stamps -------------------------------------------------

async function openMenu(p) {
  document.querySelectorAll(".ib-context-menu").forEach((m) => m.remove());
  await p._showContextMenu({ data: { originalEvent: { clientX: 10, clientY: 10 } } });
  return [...document.querySelectorAll(".ib-context-menu-item")];
}
const item = (items, text) => items.find((i) => i.textContent.trim() === text);

test("the note menu has Focus / Exit Focus", async () => {
  const { b } = await chain();
  item(await openMenu(b), "Focus").click();
  await flush();
  assert.equal(focus.getFocus()?.id, b.document.id);
  item(await openMenu(b), "Exit Focus").click();
  await flush();
  assert.equal(focus.isFocusActive(), false);
});

test("Send to Back / Bring to Front reorder notes (zones behind)", async () => {
  const zone = await addNote({ width: 800, height: 600, flags: { tint: "#ffb3d9" } });
  const n1 = await addNote({ x: 300 });
  const n2 = await addNote({ x: 500 });
  n1.document.sort = 3; n2.document.sort = 7;
  item(await openMenu(zone), "Send to Back").click();
  await flush();
  assert.ok(zone.document.sort < 3);
  item(await openMenu(zone), "Bring to Front").click();
  await flush();
  assert.ok(zone.document.sort > 7);
});

test("players may change the stacking order through the GM", async () => {
  const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("../scripts/utils/socket-handler.js", import.meta.url), "utf8"));
  assert.match(src, /SOCKET_UPDATE_ALLOWED_KEYS = new Set\(\[[^\]]*"sort"/);
});

test("more sticky colours for zones", async () => {
  const { STICKY_TINTS } = await import("../scripts/config.js");
  assert.ok(Object.keys(STICKY_TINTS).length >= 14);
  assert.equal(new Set(Object.values(STICKY_TINTS)).size, Object.keys(STICKY_TINTS).length, "no duplicates");
});

test("a sticky can put its text at the top, as a zone title", async () => {
  const p = await addNote({ width: 800, height: 600, flags: { text: "Suspects", textPosition: "top" } });
  p.shape = new PIXI.Container();
  await p._doUpdateSprites();
  assert.equal(p.noteText.anchor.y, 0);
  assert.ok(p.noteText.position.y < 60);
  p.document.flags[MODULE_ID].textPosition = "center";
  await p._doUpdateSprites();
  assert.equal(p.noteText.anchor.y, 0.5);
  assert.equal(p.noteText.position.y, 300);
});

test("stamps work on sticky notes, media notes and timelines too", async () => {
  for (const type of ["sticky", "media", "timeline"]) {
    const p = await addNote({ type, flags: { stamp: { key: "evidence.webp", rotation: 5, offsetX: 0, offsetY: 0 } } });
    p.shape = new PIXI.Container();
    await p._doUpdateSprites();
    assert.ok(p.stampSprite && !p.stampSprite.destroyed, `${type} has a stamp`);
    const items = await openMenu(p);
    assert.ok(item(items, "Stamp"), `${type} offers the Stamp menu`);
  }
});

// --- Timeline -----------------------------------------------------------------------

test("timeline entries: one per non-empty line", async () => {
  const { timelineEntries } = await import("../scripts/canvas/custom-drawing.js");
  assert.deepEqual(timelineEntries("12 March\n\n  13 March: body found  \n"), ["12 March", "13 March: body found"]);
  assert.deepEqual(timelineEntries(undefined), []);
});

test("a timeline draws one tick and label per line, alternating above and below", async () => {
  const t = await addNote({ type: "timeline", flags: { text: "Mon\nTue\nWed\nThu" } });
  t.shape = new PIXI.Container();
  await t._doUpdateSprites();
  const labels = texts(t.timelineGfx);
  assert.deepEqual(labels.map((l) => l.text), ["Mon", "Tue", "Wed", "Thu"]);
  assert.deepEqual(labels.map((l) => l.anchor.y), [1, 0, 1, 0]);
  const xs = labels.map((l) => l.position.x);
  assert.deepEqual([...xs].sort((p, q) => p - q), xs, "left to right in order");
  // switching to another type removes the timeline drawing
  t.document.flags[MODULE_ID].type = "sticky";
  await t._doUpdateSprites();
  assert.equal(t.timelineGfx, null);
});

test("creating a timeline from the toolbar works without its own settings", async () => {
  const { createNote, getNoteDimensions } = await import("../scripts/utils/creation-utils.js");
  assert.deepEqual(getNoteDimensions("timeline"), { width: 900, height: 220 });
  const sent = [];
  canvas.scene.createEmbeddedDocuments = async (type, data) => { sent.push(...data); return data; };
  await assert.doesNotReject(createNote("timeline"));
  const flags = sent.at(-1)?.flags?.[MODULE_ID];
  assert.equal(flags?.type, "timeline");
  assert.equal(flags.text.split("\n").length, 3);
  assert.equal(flags.tint, undefined, "no sticky colour on a timeline");
});

test("the toolbar has a Create Timeline button", async () => {
  const controls = { drawings: { tools: {} } };
  await Hooks.callAll("getSceneControlButtons", controls);
  assert.ok(controls.drawings.tools.createTimelineNote, "button registered");
});

test("plain yarn strings draw (regression: 5.15.0 crashed on every yarn string)", async () => {
  await pair();
  assert.doesNotThrow(() => cm.drawAllConnectionLines());
  assert.ok((cm.connectionLinesContainer.calls ?? []).some((c) => c[0] === "lineTo"), "string drawn");
});
