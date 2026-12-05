// Quick creation on the board, undo (Ctrl+Z) and the built-in help.
import { test, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { boot, freshBoard, addNote, pixiEvent, flush, MODULE_ID } from "./helpers.mjs";

let cm, qc, history, help, state, sock;
before(async () => {
  await boot();
  cm = await import("../scripts/canvas/connection-manager.js");
  qc = await import("../scripts/canvas/quick-create.js");
  history = await import("../scripts/utils/history.js");
  help = await import("../scripts/apps/board-help.js");
  sock = await import("../scripts/utils/socket-handler.js");
  state = (await import("../scripts/state.js")).InvestigationBoardState;
});
beforeEach(() => {
  qc.closeCreateMenu();
  qc.resetQuickCreate();
  help.closeHelp();
  freshBoard();
  history.clearHistory();
  game.user.isGM = true;
  state.isActive = true;
  cm.bindGlobalConnectionInteractions();
});

const notes = () => canvas.drawings.placeables.filter((p) => p.document.flags?.[MODULE_ID]?.type);
const centre = (p) => ({ x: p.document.x + p.document.shape.width / 2, y: p.document.y + p.document.shape.height / 2 });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 5; i++) await flush(); }

// --- Quick create ---------------------------------------------------------------

function leftDown(x, y, extra = {}) {
  canvas.stage.emit("pointerdown", pixiEvent(x, y, { button: 0, ...extra }));
}

test("double-click on an empty spot creates a sticky note centred there", async () => {
  leftDown(1000, 600);
  leftDown(1002, 601);
  await settle();
  assert.equal(notes().length, 1);
  const n = notes()[0];
  assert.equal(n.document.flags[MODULE_ID].type, "sticky");
  const c = centre(n);
  assert.ok(Math.abs(c.x - 1002) < 1 && Math.abs(c.y - 601) < 1);
});

test("no note from a slow double-click, a far second click, a click on a note or while pulling a string", async () => {
  const realNow = Date.now;
  let t = 1_000_000;
  Date.now = () => t;
  try {
    leftDown(500, 500); t += 600; leftDown(500, 500);        // too slow
    t += 1000; leftDown(500, 500); t += 100; leftDown(560, 500); // too far
  } finally { Date.now = realNow; }
  const existing = await addNote({ x: 100, y: 100 });
  leftDown(150, 150); leftDown(150, 150);                    // on a note
  await settle();
  assert.equal(notes().length, 1, "only the note added by the test");
  assert.equal(notes()[0], existing);
  state.isActive = false;
  leftDown(900, 900); leftDown(900, 900);                    // not in board mode
  await settle();
  assert.equal(notes().length, 1);
});

test("right-click on an empty spot offers every note type and creates the chosen one there", async () => {
  canvas.stage.emit("rightdown", pixiEvent(800, 500));
  canvas.stage.emit("rightclick", pixiEvent(800, 500));
  const menu = document.querySelector(".ib-create-menu");
  assert.ok(menu, "menu shown");
  const types = [...menu.querySelectorAll(".ib-context-menu-item")].map((i) => i.dataset.type);
  assert.deepEqual(types, ["sticky", "photo", "index", "timeline", "checklist", "handout", "media", "pin"]);
  menu.querySelector('[data-type="timeline"]').click();
  await settle();
  assert.equal(document.querySelector(".ib-create-menu"), null, "menu closed");
  const n = notes()[0];
  assert.equal(n.document.flags[MODULE_ID].type, "timeline");
  const c = centre(n);
  assert.ok(Math.abs(c.x - 800) < 1 && Math.abs(c.y - 500) < 1);
});

test("right-click on a string still opens the string palette, not the create menu", async () => {
  const b = await addNote({ x: 700, y: 100 });
  const a = await addNote({ x: 100, y: 100, flags: { connections: [{ targetId: b.document.id, color: "#ff0000" }] } });
  const p0 = a._getPinPosition(), p1 = b._getPinPosition();
  const mid = cm.connectionMidpoint(p0, "top", p1, "top");
  canvas.stage.emit("rightdown", pixiEvent(mid.x, mid.y));
  canvas.stage.emit("rightclick", pixiEvent(mid.x, mid.y));
  assert.ok(document.querySelector(".ib-yarn-palette"));
  assert.equal(document.querySelector(".ib-create-menu"), null);
  (await import("../scripts/apps/yarn-palette.js")).closeYarnPalette();
});

test("the create menu closes with Escape or a click elsewhere", async () => {
  qc.showCreateMenu(10, 10, { x: 0, y: 0 });
  await wait(5);
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(document.querySelector(".ib-create-menu"), null);
  qc.showCreateMenu(10, 10, { x: 0, y: 0 });
  await wait(5);
  document.body.dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true }));
  assert.equal(document.querySelector(".ib-create-menu"), null);
});

// --- Undo -------------------------------------------------------------------------

test("undo a move", async () => {
  const p = await addNote({ x: 100, y: 100 });
  await sock.collaborativeUpdate(p.document.id, { x: 400, y: 250 });
  assert.equal(history.undoCount(), 1);
  assert.equal(await history.undo(), true);
  assert.equal(p.document.x, 100);
  assert.equal(p.document.y, 100);
  assert.equal(history.undoCount(), 0, "undo doesn't record itself");
});

test("undo a text edit, including fields that didn't exist before", async () => {
  const p = await addNote({ flags: { text: "old" } });
  await sock.collaborativeUpdate(p.document.id, {
    [`flags.${MODULE_ID}.text`]: "new",
    [`flags.${MODULE_ID}.textPosition`]: "top",
  });
  await history.undo();
  assert.equal(p.document.flags[MODULE_ID].text, "old");
  assert.equal("textPosition" in p.document.flags[MODULE_ID], false, "added field removed again");
});

test("undo a new note deletes it; undo a deletion brings it back with the same id", async () => {
  await qc.createNoteAt("sticky", { x: 500, y: 500 });
  await settle();
  assert.equal(notes().length, 1);
  const id = notes()[0].document.id;
  await wait(history.BATCH_MS + 20);           // separate step
  await history.undo();
  await settle();
  assert.equal(notes().length, 0, "creation undone");

  const kept = await addNote({ flags: { text: "keep me" } });
  const keptId = kept.document.id;
  await sock.collaborativeDelete(keptId);
  await settle();
  assert.equal(notes().length, 0);
  await history.undo();
  await settle();
  const back = canvas.drawings.get(keptId);
  assert.ok(back, "same id, so strings to it reconnect");
  assert.equal(back.document.flags[MODULE_ID].text, "keep me");
  assert.ok(id);
});

test("changes made together are undone together; older steps stay", async () => {
  const p = await addNote({ x: 0, y: 0 });
  await sock.collaborativeUpdate(p.document.id, { x: 100 });
  await wait(history.BATCH_MS + 20);
  await sock.collaborativeUpdate(p.document.id, { x: 200 });
  await sock.collaborativeUpdate(p.document.id, { y: 300 });   // same batch
  assert.equal(history.undoCount(), 2);
  await history.undo();
  assert.deepEqual([p.document.x, p.document.y], [100, 0]);
  await history.undo();
  assert.equal(p.document.x, 0);
});

test("previews (slider, wheel) are recorded once, with the value from before the preview", async () => {
  const ns = await import("../scripts/utils/note-size.js");
  const p = await addNote({ width: 200, height: 200 });
  await ns.previewNoteTransform(p, { width: 260, height: 260 });
  await ns.previewNoteTransform(p, { width: 320, height: 320 });
  await ns.commitNoteTransform(p);
  assert.equal(p.document.shape.width, 320);
  await history.undo();
  assert.equal(p.document.shape.width, 200);
});

test("a player's change done by the GM is in the player's history, not the GM's", async () => {
  const p = await addNote({ x: 10 });
  await p.document.update({ x: 50 }, { ibProxyFor: "player1" });   // GM's client, for a player
  assert.equal(history.undoCount(), 0, "not the GM's own change");

  // Now on the player's client: no permission, the request goes to the GM
  game.user.isGM = false;
  p.document.testUserPermission = () => false;
  sock.initSocket();
  const emitted = [];
  const realEmit = game.socket.emit;
  game.socket.emit = (name, data) => emitted.push(data);
  try {
    await sock.collaborativeUpdate(p.document.id, { x: 90 });
    assert.equal(history.undoCount(), 1, "recorded for the player");
    assert.equal(emitted.at(-1).action, "updateDrawing");
    assert.equal(emitted.at(-1).options.ibUndo, false);
    await history.undo();
    const back = emitted.at(-1);
    assert.equal(back.updateData.x, 50, "old value sent back through the GM");
    assert.equal(back.options.ibUndo, true, "marked as an undo, so not recorded again");
    assert.equal(history.undoCount(), 0);
  } finally {
    game.socket.emit = realEmit;
  }
});

test("a player's drag (re-routed to the GM by main.js) is still recorded", async () => {
  // history.js registers its preUpdateDrawing hook before main.js, whose re-route
  // returns false and stops later handlers
  const p = await addNote({ x: 10 });
  game.user.isGM = false;
  p.document.testUserPermission = () => false;
  sock.initSocket();
  const emitted = [];
  const realEmit = game.socket.emit;
  game.socket.emit = (name, data) => emitted.push(data);
  try {
    await p.document.update({ x: 300 });
    assert.equal(p.document.x, 10, "blocked locally, sent to the GM");
    assert.equal(emitted.at(-1)?.action, "updateDrawing");
    assert.equal(history.undoCount(), 1);
  } finally {
    game.socket.emit = realEmit;
  }
});

test("a note the GM deleted for this player can be brought back by the player", async () => {
  const p = await addNote({ flags: { text: "evidence" } });
  const id = p.document.id;
  await p.document.delete({ ibDelete: true, ibProxyFor: game.user.id });
  await settle();
  assert.equal(history.undoCount(), 1);
  await history.undo();
  await settle();
  assert.equal(canvas.drawings.get(id)?.document.flags[MODULE_ID].text, "evidence");
});

test("undo only touches the current scene", async () => {
  const p = await addNote({ x: 0 });
  await sock.collaborativeUpdate(p.document.id, { x: 100 });
  const scene = canvas.scene;
  canvas.scene = { ...scene, id: "other", drawings: scene.drawings };
  assert.equal(history.undoCount(), 0);
  assert.equal(await history.undo(), false);
  canvas.scene = scene;
  assert.equal(history.undoCount(), 1);
});

test("Ctrl+Z is a board keybinding that only acts in board mode with something to undo", async () => {
  const calls = [];
  const realRegister = game.keybindings.register;
  game.keybindings.register = (ns, key, cfg) => calls.push([key, cfg]);
  await Hooks.callAll("init");
  game.keybindings.register = realRegister;
  const undoKey = calls.find(([k]) => k === "undoBoard")?.[1];
  assert.ok(undoKey, "registered");
  assert.deepEqual(undoKey.editable, [{ key: "KeyZ", modifiers: ["Control"] }]);
  assert.equal(undoKey.precedence, CONST.KEYBINDING_PRECEDENCE.PRIORITY);
  assert.equal(undoKey.onDown(), false, "nothing to undo: left to Foundry");
  const p = await addNote({ x: 0 });
  await sock.collaborativeUpdate(p.document.id, { x: 100 });
  state.isActive = false;
  assert.equal(undoKey.onDown(), false, "not in board mode");
  state.isActive = true;
  assert.equal(undoKey.onDown(), true);
  await settle();
  assert.equal(p.document.x, 0);
  const helpKey = calls.find(([k]) => k === "boardHelp")?.[1];
  assert.deepEqual(helpKey.editable, [{ key: "KeyH", modifiers: ["Shift"] }]);
});

// --- Help ------------------------------------------------------------------------------

test("the help panel lists every gesture and closes with Escape or ×", async () => {
  help.toggleHelp();
  const panel = document.getElementById("ib-board-help");
  assert.ok(panel);
  const text = panel.textContent;
  for (const needle of ["Double-click an empty spot", "Right-click a string", "Alt + wheel", "Ctrl + wheel", "Ctrl + Z"]) {
    assert.ok(text.includes(needle), `mentions ${needle}`);
  }
  await wait(5);
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(help.isHelpOpen(), false);
  help.openHelp();
  document.querySelector("#ib-board-help .ib-help-close").click();
  assert.equal(help.isHelpOpen(), false);
});

test("toolbar has Undo and Help buttons", async () => {
  const controls = { drawings: { tools: {} } };
  await Hooks.callAll("getSceneControlButtons", controls);
  assert.ok(controls.drawings.tools.undoBoard);
  assert.ok(controls.drawings.tools.boardHelp);
  controls.drawings.tools.boardHelp.onChange();
  assert.equal(help.isHelpOpen(), true);
});

test("the help hint is shown once per user", async () => {
  const shown = [];
  const real = ui.notifications.info;
  ui.notifications.info = (m) => shown.push(m);
  help.maybeShowHelpHint();
  help.maybeShowHelpHint();
  ui.notifications.info = real;
  assert.equal(shown.length, 1);
  assert.match(shown[0], /\?/);
});

// --- Redo ------------------------------------------------------------------------------

test("redo puts back what undo removed, for moves, new notes and deletions", async () => {
  const p = await addNote({ x: 0, y: 0 });
  await sock.collaborativeUpdate(p.document.id, { x: 150 });
  await history.undo();
  assert.equal(p.document.x, 0);
  assert.equal(history.redoCount(), 1);
  assert.equal(await history.redo(), true);
  assert.equal(p.document.x, 150);
  assert.equal(history.undoCount(), 1, "redone change can be undone again");
  await history.undo();
  assert.equal(p.document.x, 0);

  await wait(history.BATCH_MS + 20);
  await qc.createNoteAt("sticky", { x: 900, y: 900 });
  await settle();
  const id = notes().find((n) => n !== p).document.id;
  await history.undo();
  await settle();
  assert.equal(canvas.drawings.get(id), undefined);
  await history.redo();
  await settle();
  assert.ok(canvas.drawings.get(id), "same note back, same id");

  await wait(history.BATCH_MS + 20);
  await sock.collaborativeDelete(id);
  await settle();
  await history.undo();
  await settle();
  assert.ok(canvas.drawings.get(id));
  await history.redo();
  await settle();
  assert.equal(canvas.drawings.get(id), undefined, "deleted again");
});

test("redo also restores fields that undo removed", async () => {
  const p = await addNote({ flags: { text: "a" } });
  await sock.collaborativeUpdate(p.document.id, { [`flags.${MODULE_ID}.textPosition`]: "top" });
  await history.undo();
  assert.equal("textPosition" in p.document.flags[MODULE_ID], false);
  await history.redo();
  assert.equal(p.document.flags[MODULE_ID].textPosition, "top");
});

test("a new change after undo ends the redo chain", async () => {
  const p = await addNote({ x: 0 });
  await sock.collaborativeUpdate(p.document.id, { x: 100 });
  await history.undo();
  assert.equal(history.redoCount(), 1);
  await sock.collaborativeUpdate(p.document.id, { y: 500 });
  assert.equal(history.redoCount(), 0);
  assert.equal(await history.redo(), false);
});

test("Ctrl+Y / Ctrl+Shift+Z and a toolbar button for redo", async () => {
  const calls = [];
  const realRegister = game.keybindings.register;
  game.keybindings.register = (ns, key, cfg) => calls.push([key, cfg]);
  await Hooks.callAll("init");
  game.keybindings.register = realRegister;
  const redoKey = calls.find(([k]) => k === "redoBoard")?.[1];
  assert.deepEqual(redoKey.editable, [{ key: "KeyY", modifiers: ["Control"] }, { key: "KeyZ", modifiers: ["Control", "Shift"] }]);
  assert.equal(redoKey.onDown(), false, "nothing to redo: left to Foundry");
  const controls = { drawings: { tools: {} } };
  await Hooks.callAll("getSceneControlButtons", controls);
  assert.ok(controls.drawings.tools.redoBoard);
});
