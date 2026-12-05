// Frames that carry their notes, snapping and Align / Distribute, checklist notes,
// board lock and board search.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, addNote, flush, pixiEvent, MODULE_ID } from "./helpers.mjs";

let frames, align, search, lock, sock, history, state, cd;
before(async () => {
  await boot();
  frames = await import("../scripts/canvas/frames.js");
  align = await import("../scripts/canvas/align.js");
  search = await import("../scripts/canvas/board-search.js");
  lock = await import("../scripts/utils/board-lock.js");
  sock = await import("../scripts/utils/socket-handler.js");
  history = await import("../scripts/utils/history.js");
  cd = await import("../scripts/canvas/custom-drawing.js");
  state = (await import("../scripts/state.js")).InvestigationBoardState;
});
beforeEach(() => {
  search.closeSearch();
  freshBoard();
  history.clearHistory();
  game.user.isGM = true;
  state.isActive = true;
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 5; i++) await flush(); }
const afterFollow = () => wait(frames.FRAME_FOLLOW_MS + 30);

/** A Foundry-like drag event from one world point to another. */
function dragEvent(from, to, keys = {}) {
  return { interactionData: { origin: from, destination: to }, data: { originalEvent: { ...keys } } };
}
async function drag(p, from, to, keys = {}) {
  const e = dragEvent(from, from, keys);
  p._onDragLeftStart(e);
  e.interactionData.destination = to;
  p._onDragLeftMove(e);
  await p._onDragLeftDrop(e);
  await settle();
  return e;
}
/** Open a note's menu and return it. */
async function menuOf(p) {
  await p._showContextMenu({ clientX: 10, clientY: 10 });
  return document.querySelector(".ib-context-menu");
}
async function asPlayer(fn) {
  game.user.isGM = false;
  const emitted = [];
  const realEmit = game.socket.emit;
  sock.initSocket();
  game.socket.emit = (name, data) => emitted.push(data);
  try { return await fn(emitted); }
  finally { game.socket.emit = realEmit; game.user.isGM = true; }
}

// --- Frames -------------------------------------------------------------------

async function zone() {
  const frame = await addNote({ type: "sticky", x: 0, y: 0, width: 800, height: 600, flags: { frame: true } });
  const inside = await addNote({ x: 100, y: 100 });                // centre (200, 200)
  const pin = await addNote({ type: "pin", x: 500, y: 400 });
  const outside = await addNote({ x: 900, y: 100 });
  const locked = await addNote({ x: 300, y: 300, locked: true });
  return { frame, inside, pin, outside, locked };
}

test("a frame's notes are the smaller unlocked notes whose centre lies on it", async () => {
  const { frame, inside, pin } = await zone();
  const big = await addNote({ x: -50, y: -50, width: 1200, height: 900 });   // a zone behind
  const ids = frames.frameChildren(frame.document).map((d) => d.id).sort();
  assert.deepEqual(ids, [inside.document.id, pin.document.id].sort());
  assert.ok(!ids.includes(big.document.id));
  // Not a frame: no children
  await frame.document.update({ [`flags.${MODULE_ID}.frame`]: false });
  assert.deepEqual(frames.frameChildren(frame.document), []);
});

test("a rotated frame tests its own rotated rectangle", async () => {
  const frame = await addNote({ x: 0, y: 0, width: 1000, height: 100, rotation: 90, flags: { frame: true } });
  // Turned a quarter: the frame now covers x 450-550, y -450-550
  const onIt = await addNote({ x: 450, y: -300, width: 100, height: 100 });
  const offIt = await addNote({ x: 800, y: 0, width: 100, height: 100 });
  const ids = frames.frameChildren(frame.document).map((d) => d.id);
  assert.ok(ids.includes(onIt.document.id));
  assert.ok(!ids.includes(offIt.document.id));
});

test("moving a frame (keys, API) moves its notes by the same offset; others stay", async () => {
  const { frame, inside, pin, outside, locked } = await zone();
  await frame.document.update({ x: 50, y: 20 });
  await afterFollow();
  await settle();
  assert.deepEqual([inside.document.x, inside.document.y], [150, 120]);
  assert.deepEqual([pin.document.x, pin.document.y], [550, 420]);
  assert.deepEqual([outside.document.x, locked.document.x], [900, 300]);
});

test("an ordinary note moving carries nothing", async () => {
  const { frame, inside } = await zone();
  await frame.document.update({ [`flags.${MODULE_ID}.frame`]: false });
  await frame.document.update({ x: 50 });
  await afterFollow();
  assert.equal(inside.document.x, 100);
});

test("dragging a frame drags its notes along in the same move, once, then lets them go", async () => {
  const { frame, inside, pin, outside } = await zone();
  frame.control();
  const e = dragEvent({ x: 10, y: 10 }, { x: 10, y: 10 });
  frame._onDragLeftStart(e);
  assert.equal(inside.controlled, true, "picked up for the drag");
  assert.equal(e.interactionData.clones.length, 3, "frame + its two notes previewed together");
  e.interactionData.destination = { x: 110, y: 60 };
  frame._onDragLeftMove(e);
  await frame._onDragLeftDrop(e);
  await settle();
  await afterFollow();
  await settle();
  assert.deepEqual([frame.document.x, frame.document.y], [100, 50]);
  assert.deepEqual([inside.document.x, inside.document.y], [200, 150], "moved once, not twice");
  assert.deepEqual([pin.document.x, pin.document.y], [600, 450]);
  assert.equal(outside.document.x, 900);
  assert.equal(inside.controlled, false, "released after the drop");
  assert.equal(frame.controlled, true);
});

test("Alt + drag moves the frame alone", async () => {
  const { frame, inside } = await zone();
  frame.control();
  await drag(frame, { x: 10, y: 10 }, { x: 110, y: 10 }, { altKey: true });
  await afterFollow();
  await settle();
  assert.equal(frame.document.x, 100);
  assert.equal(inside.document.x, 100, "left in place");
});

test("a frame move and its notes are one undo step", async () => {
  const { frame, inside } = await zone();
  await sock.collaborativeUpdate(frame.document.id, { x: 40 });
  await afterFollow();
  await settle();
  assert.equal(inside.document.x, 140);
  assert.equal(history.undoCount(), 1);
  await history.undo();
  await settle();
  await afterFollow();
  assert.deepEqual([frame.document.x, inside.document.x], [0, 100], "both back, nothing carried twice");
});

test("a player moving a frame asks the GM to move its notes too", async () => {
  const { frame, inside } = await zone();
  for (const p of canvas.drawings.placeables) p.document.testUserPermission = () => false;
  await asPlayer(async (emitted) => {
    await frame.document.update({ x: 30 });
    await afterFollow();
    const moves = emitted.filter((m) => m.action === "updateDrawing");
    assert.ok(moves.some((m) => m.drawingId === frame.document.id && m.updateData.x === 30));
    assert.ok(moves.some((m) => m.drawingId === inside.document.id && m.updateData.x === 130));
  });
});

test("the note menu turns a frame on and off (not on photos)", async () => {
  const sticky = await addNote({ x: 0, y: 0 });
  let menu = await menuOf(sticky);
  const toggle = menu.querySelector(".ib-frame-toggle");
  assert.match(toggle.textContent, /Frame: carries/);
  toggle.click();
  await settle();
  assert.equal(sticky.document.flags[MODULE_ID].frame, true);
  menu = await menuOf(sticky);
  assert.match(menu.querySelector(".ib-frame-toggle").textContent, /turn off/);
  const photo = await addNote({ type: "photo", x: 500 });
  menu = await menuOf(photo);
  assert.equal(menu.querySelector(".ib-frame-toggle"), null);
});

// --- Snapping ------------------------------------------------------------------

test("computeSnap finds the closest edge or centre within reach, with guides", () => {
  const moving = { x: 104, y: 300, w: 200, h: 200 };
  const other = { x: 100, y: 0, w: 200, h: 200 };
  const snap = align.computeSnap(moving, [other], 8);
  assert.equal(snap.dx, -4, "left edges line up");
  assert.equal(snap.dy, 0, "nothing near vertically");
  assert.deepEqual(snap.guides, [{ x1: 100, y1: 0, x2: 100, y2: 500 }]);
  assert.deepEqual(align.computeSnap({ x: 130, y: 300, w: 200, h: 200 }, [other], 8), { dx: 0, dy: 0, guides: [] });
});

test("a dragged note snaps to its neighbour, shows a guide, and lands aligned", async () => {
  const other = await addNote({ x: 100, y: 0 });
  const moving = await addNote({ x: 500, y: 400 });
  moving.control();
  const e = dragEvent({ x: 600, y: 500 }, { x: 600, y: 500 });
  moving._onDragLeftStart(e);
  e.interactionData.destination = { x: 205, y: 500 };   // left edge 105: 5 px off
  moving._onDragLeftMove(e);
  const guide = canvas.interface.children.find((c) => c.calls?.some((x) => x[0] === "lineTo"));
  assert.ok(guide, "a guide line is drawn");
  await moving._onDragLeftDrop(e);
  await settle();
  assert.equal(moving.document.x, 100);
  assert.equal(other.document.x, 100);
  assert.ok(!canvas.interface.children.includes(guide), "guide gone after the drop");
});

test("Shift, or the setting, places the note freely", async () => {
  await addNote({ x: 100, y: 0 });
  const moving = await addNote({ x: 500, y: 400 });
  moving.control();
  await drag(moving, { x: 600, y: 500 }, { x: 205, y: 500 }, { shiftKey: true });
  assert.equal(moving.document.x, 105);
  await game.settings.set(MODULE_ID, "snapNotes", false);
  await drag(moving, { x: 0, y: 0 }, { x: -1, y: 0 });
  assert.equal(moving.document.x, 104);
});

// --- Align / Distribute -------------------------------------------------------------

test("align and distribute compute the right positions", () => {
  const doc = (x, y, w = 100, h = 100) => ({ id: `n${x}`, x, y, shape: { width: w, height: h }, locked: false });
  const docs = [doc(0, 0), doc(300, 50, 200), doc(1000, 20)];
  const map = (mode) => Object.fromEntries(align.arrangeChanges(docs, mode).map(([id, c]) => [id, c]));
  assert.deepEqual(map("left"), { n300: { x: 0 }, n1000: { x: 0 } });
  assert.deepEqual(map("right"), { n0: { x: 1000 }, n300: { x: 900 } });
  assert.deepEqual(map("top"), { n300: { y: 0 }, n1000: { y: 0 } });
  assert.deepEqual(map("bottom"), { n0: { y: 50 }, n1000: { y: 50 } });
  // 1100 wide, 400 of notes: three gaps of 350 → second note at 450
  assert.deepEqual(map("hspace"), { n300: { x: 450 } });
});

test("with several notes selected, the menu aligns them", async () => {
  const a = await addNote({ x: 0, y: 0 });
  const b = await addNote({ x: 400, y: 80 });
  const c = await addNote({ x: 900, y: 40 });
  let menu = await menuOf(a);
  assert.equal(menu.querySelector(".ib-align-menu"), null, "one note: no Align");
  a.control(); b.control({ releaseOthers: false }); c.control({ releaseOthers: false });
  menu = await menuOf(b);
  const item = menu.querySelector(".ib-align-menu");
  assert.match(item.textContent, /Align \(3 notes\)/);
  const modes = [...item.querySelectorAll("[data-mode]")].map((i) => i.dataset.mode);
  assert.deepEqual(modes, ["left", "hcenter", "right", "top", "vmiddle", "bottom", "hspace", "vspace"]);
  item.querySelector('[data-mode="top"]').click();
  await settle();
  assert.deepEqual([a.document.y, b.document.y, c.document.y], [0, 0, 0]);
  assert.equal(history.undoCount(), 1, "one undo step");
});

// --- Checklist ------------------------------------------------------------------

test("checklist text: one item per line, [x] ticked, # heading; ticking rewrites the prefix", () => {
  const text = "# Leads\n[ ] Question the witness\n[x] Search the office\nCheck the alibi\n";
  assert.deepEqual(cd.checklistItems(text).map(({ line, heading, done, text: tx }) => [line, heading, done, tx]), [
    [0, true, false, "Leads"],
    [1, false, false, "Question the witness"],
    [2, false, true, "Search the office"],
    [3, false, false, "Check the alibi"],
  ]);
  assert.equal(cd.toggleChecklistText(text, 1).split("\n")[1], "[x] Question the witness");
  assert.equal(cd.toggleChecklistText(text, 2).split("\n")[2], "[ ] Search the office");
  assert.equal(cd.toggleChecklistText(text, 3).split("\n")[3], "[x] Check the alibi");
  assert.equal(cd.toggleChecklistText(text, 0), text, "headings have no box");
});

test("a checklist draws a box per item, ticked ones struck through, and a click on a box ticks it", async () => {
  const p = await addNote({ type: "checklist", x: 0, y: 0, flags: { text: "# Leads\n[ ] Witness\n[x] Office", fontSize: 16 } });
  p.shape = new PIXI.Container();
  await p._doUpdateSprites();
  const texts = p.checklistGfx.children.filter((c) => c instanceof PIXI.Text).map((c) => c.text);
  assert.deepEqual(texts, ["Leads", "Witness", "Office"]);
  assert.equal(p._ibChecklistRows.length, 2, "two boxes, none for the heading");
  const rects = p.checklistGfx.children[0].calls.filter((c) => c[0] === "drawRect");
  assert.ok(rects.length >= 4, "shadow, paper and two boxes");

  const box = p._ibChecklistRows.find((r) => r.line === 1);
  p._onClickLeft(pixiEvent((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2));
  await settle();
  assert.equal(p.document.flags[MODULE_ID].text.split("\n")[1], "[x] Witness");
  assert.equal(p.controlled, undefined, "ticking doesn't select");

  p._onClickLeft(pixiEvent(250, 300));   // on the paper, away from the boxes
  assert.equal(p.controlled, true, "anywhere else selects as usual");
});

test("checklists can be created from the toolbar and the right-click menu", async () => {
  const controls = { drawings: { tools: {} } };
  await Hooks.callAll("getSceneControlButtons", controls);
  await controls.drawings.tools.createChecklistNote.onChange();
  await settle();
  const note = canvas.drawings.placeables.find((p) => p.document.flags[MODULE_ID]?.type === "checklist");
  assert.ok(note);
  assert.match(note.document.flags[MODULE_ID].text, /^# Leads\n\[ \] /);
  assert.equal(note.document.shape.width, 320);
});

// --- Board lock -------------------------------------------------------------------

test("the GM's padlock locks the board: players look but change nothing", async () => {
  const p = await addNote({ x: 0, y: 0 });
  p.document.testUserPermission = () => false;
  const controls = { drawings: { tools: {} } };
  await Hooks.callAll("getSceneControlButtons", controls);
  assert.equal(controls.drawings.tools.lockBoard.icon, "fas fa-lock-open");
  await controls.drawings.tools.lockBoard.onChange();
  assert.equal(lock.isBoardLocked(), true);
  assert.match(document.getElementById("ib-lock-banner").textContent, /locked for players/);
  assert.equal(p._canDrag(game.user), true, "the GM is never locked out");

  const warnings = [];
  const realWarn = ui.notifications.warn;
  ui.notifications.warn = (m) => warnings.push(m);
  try {
    await asPlayer(async (emitted) => {
      lock.updateLockBanner();
      assert.match(document.getElementById("ib-lock-banner").textContent, /locked by the GM/);
      assert.equal(p._canDrag(game.user), false);
      assert.equal(p._canControl(game.user), false);
      await sock.collaborativeUpdate(p.document.id, { x: 99 });
      await sock.collaborativeCreate({ flags: { [MODULE_ID]: { type: "sticky" } } });
      await sock.collaborativeDelete(p.document.id);
      assert.equal(emitted.length, 0, "nothing sent to the GM");
      await p.document.update({ x: 50 });
      assert.equal(p.document.x, 0, "direct change refused too");
      assert.equal(history.undoCount(), 0, "a refused change is not in the history");
      assert.equal(await menuOf(p), null, "no note menu");
      assert.ok(warnings.length >= 1);
      assert.match(warnings[0], /locked the board/);
    });
  } finally {
    ui.notifications.warn = realWarn;
  }

  // The GM refuses a player's request that still arrives
  sock.handleSocketMessage({ action: "updateDrawing", sceneId: canvas.scene.id, drawingId: p.document.id, updateData: { x: 70 }, requestingUser: "player1" });
  await settle();
  assert.equal(p.document.x, 0);

  await Hooks.callAll("getSceneControlButtons", controls);
  assert.equal(controls.drawings.tools.lockBoard.icon, "fas fa-lock");
  await controls.drawings.tools.lockBoard.onChange();
  assert.equal(lock.isBoardLocked(), false);
  assert.equal(document.getElementById("ib-lock-banner"), null);
});

test("players have no padlock button", async () => {
  game.user.isGM = false;
  const controls = { drawings: { tools: {} } };
  await Hooks.callAll("getSceneControlButtons", controls);
  game.user.isGM = true;
  assert.equal(controls.drawings.tools.lockBoard, undefined);
  assert.ok(controls.drawings.tools.searchBoard);
});

// --- Search ----------------------------------------------------------------------

test("search ignores case and accents, and players never find hidden notes", async () => {
  const a = await addNote({ x: 0, y: 300, flags: { text: "Élise was at the docks" } });
  const b = await addNote({ x: 0, y: 0, flags: { text: "Find ELISE" } });
  const doc = await addNote({ type: "document", x: 500, flags: { title: "Report", text: "<p>Signed: <b>élise</b></p>" } });
  await addNote({ x: 900, flags: { text: "nothing here" } });
  const hidden = await addNote({ x: 0, y: 900, flags: { text: "elise, secret" } });
  hidden.document.hidden = true;
  assert.deepEqual(search.searchNotes("elise").map((p) => p.id), [b.id, doc.id, a.id, hidden.id], "top to bottom");
  game.user.isGM = false;
  assert.ok(!search.searchNotes("elise").includes(hidden));
  game.user.isGM = true;
  assert.deepEqual(search.searchNotes("   "), []);
});

test("Ctrl+F opens the search; typing outlines the notes and goes to the first; Enter goes on", async () => {
  const a = await addNote({ x: 0, y: 0, flags: { text: "knife" } });
  const b = await addNote({ x: 1000, y: 500, flags: { text: "a bloody knife" } });
  const calls = [];
  const realRegister = game.keybindings.register;
  game.keybindings.register = (ns, key, cfg) => calls.push([key, cfg]);
  await Hooks.callAll("init");
  game.keybindings.register = realRegister;
  const key = calls.find(([k]) => k === "searchBoard")?.[1];
  assert.deepEqual(key.editable, [{ key: "KeyF", modifiers: ["Control"] }]);
  state.isActive = false;
  assert.equal(key.onDown(), false, "outside the board, the browser's own search");
  state.isActive = true;
  assert.equal(key.onDown(), true);

  const panel = document.getElementById("ib-board-search");
  const input = panel.querySelector("input");
  input.value = "KNIFE";
  input.dispatchEvent(new window.Event("input"));
  assert.equal(panel.querySelector(".ib-search-count").textContent, "1 / 2");
  assert.deepEqual(canvas.pans.at(-1), { x: 100, y: 100, duration: 350 });
  const outline = canvas.interface.children.find((c) => c.calls?.filter((x) => x[0] === "drawPolygon").length === 2);
  assert.ok(outline, "both notes outlined");

  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(panel.querySelector(".ib-search-count").textContent, "2 / 2");
  assert.equal(canvas.pans.at(-1).x, b.document.x + 100);
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
  assert.equal(panel.querySelector(".ib-search-count").textContent, "1 / 2");

  input.value = "gun";
  input.dispatchEvent(new window.Event("input"));
  assert.equal(panel.querySelector(".ib-search-count").textContent, "none");

  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(document.getElementById("ib-board-search"), null);
  assert.ok(!canvas.interface.children.includes(outline), "outlines cleared");
  void a;
});
