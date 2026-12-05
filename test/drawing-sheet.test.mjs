// The note edit window, rendered from the real Handlebars template: size and
// rotation sliders (live preview), grow-to-fit on save, text position, timeline.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Handlebars from "handlebars";
import { boot, freshBoard, addNote, flush, MODULE_ID } from "./helpers.mjs";

const template = Handlebars.compile(readFileSync(new URL("../templates/drawing-sheet.html", import.meta.url), "utf8"));
Handlebars.registerHelper("eq", (a, b) => a === b);
Handlebars.registerHelper("or", (a, b) => a || b);
Handlebars.registerHelper("and", (a, b) => a && b);
Handlebars.registerHelper("concat", (...args) => args.slice(0, -1).join(""));
Handlebars.registerHelper("localize", (key, options) => {
  const hash = options?.hash ?? {};
  return Object.keys(hash).length ? game.i18n.format(key, hash) : game.i18n.localize(key);
});

let CustomDrawingSheet;
before(async () => {
  await boot();
  ({ CustomDrawingSheet } = await import("../scripts/apps/drawing-sheet.js"));
});
beforeEach(() => freshBoard());

/** Open the edit window for a note: prepare context, render the template, wire it up. */
async function openSheet(placeable) {
  const sheet = new CustomDrawingSheet({ document: placeable.document });
  const context = await sheet._prepareContext({});
  const host = document.createElement("div");
  host.innerHTML = template(context);
  document.body.appendChild(host);
  sheet.element = host;
  sheet._onRender(context, {});
  return { sheet, form: host.querySelector("form"), context };
}
const input = (el, value) => { el.value = String(value); el.dispatchEvent(new window.Event("input")); };
async function save(form) {
  form.dispatchEvent(new window.Event("submit", { cancelable: true }));
  for (let i = 0; i < 5; i++) await flush();
}

test("the sliders start at the note's current size and rotation", async () => {
  const p = await addNote({ width: 300, height: 300, rotation: -7 });
  const { form } = await openSheet(p);
  assert.equal(form.querySelector("[name=noteSize]").value, "150");
  assert.equal(form.querySelector("[name=noteRotation]").value, "-7");
});

test("moving the sliders previews on the board; Save stores it in one update", async () => {
  const p = await addNote({ width: 200, height: 200 });
  const { form } = await openSheet(p);
  input(form.querySelector("[name=noteSize]"), 200);
  input(form.querySelector("[name=noteRotation]"), 12);
  await flush();
  assert.equal(p.document.shape.width, 400, "previewed");
  assert.equal(p.document.rotation, 12, "previewed");
  assert.equal(p.document.updates.length, 0, "nothing saved yet");
  await save(form);
  assert.equal(p.document.updates.length, 1);
  const u = p.document.updates[0];
  assert.equal(u["shape.width"], 400);
  assert.equal(u["shape.height"], 400);
  assert.equal(u.rotation, 12);
});

test("closing without saving puts the note back", async () => {
  const p = await addNote({ width: 200, height: 200 });
  const { sheet, form } = await openSheet(p);
  input(form.querySelector("[name=noteSize]"), 300);
  await flush();
  await sheet.close();
  await flush();
  assert.equal(p.document.shape.width, 200);
  assert.equal(p.document.updates.length, 0);
});

test("dice gives a small tilt, undo straightens", async () => {
  const p = await addNote();
  const { form } = await openSheet(p);
  form.querySelector(".ib-random-tilt").click();
  await flush();
  const r = p.document.rotation;
  assert.ok(Math.abs(r) >= 2 && Math.abs(r) <= 8, `tilt ${r}`);
  form.querySelector(".ib-reset-tilt").click();
  await flush();
  assert.equal(p.document.rotation, 0);
});

test("longer text at the chosen font size grows the note on Save", async () => {
  const p = await addNote({ width: 200, height: 200, flags: { text: "short", fontSize: 16 } });
  const { form } = await openSheet(p);
  form.querySelector("[name=text]").value = "x".repeat(300);
  await save(form);
  const u = p.document.updates[0];
  assert.ok(u["shape.width"] > 200, "grew");
  assert.equal(u["shape.width"], u["shape.height"], "kept square");
  assert.equal(u[`flags.${MODULE_ID}.fontSize`], 16, "font size kept");
});

test("a size-only change never grows the note back", async () => {
  const p = await addNote({ width: 400, height: 400, flags: { text: "x".repeat(300), fontSize: 16 } });
  const { form } = await openSheet(p);
  input(form.querySelector("[name=noteSize]"), 100);
  await save(form);
  assert.equal(p.document.updates[0]["shape.width"], 200);
});

test("grow-to-fit can be turned off", async () => {
  await game.settings.set(MODULE_ID, "growNotesToFit", false);
  const p = await addNote({ width: 200, height: 200, flags: { text: "short", fontSize: 16 } });
  const { form } = await openSheet(p);
  form.querySelector("[name=text]").value = "x".repeat(300);
  await save(form);
  assert.equal(p.document.updates[0]["shape.width"], undefined);
});

test("text position (zone title) is offered on stickies and saved", async () => {
  const p = await addNote();
  const { form } = await openSheet(p);
  const select = form.querySelector("[name=textPosition]");
  assert.ok(select);
  select.value = "top";
  await save(form);
  assert.equal(p.document.updates[0][`flags.${MODULE_ID}.textPosition`], "top");
});

test("timeline: one-line-per-tick text box, size and rotation, no text position", async () => {
  const p = await addNote({ type: "timeline", flags: { text: "a\nb" } });
  const { form } = await openSheet(p);
  assert.match(form.textContent, /one date or event per line/);
  assert.ok(form.querySelector("[name=noteSize]"));
  assert.ok(form.querySelector("[name=noteRotation]"));
  assert.equal(form.querySelector("[name=textPosition]"), null);
});

test("pins get no size or rotation controls", async () => {
  const p = await addNote({ type: "pin" });
  const { form } = await openSheet(p);
  assert.equal(form.querySelector("[name=noteRotation]"), null);
  assert.equal(form.querySelector("[name=noteSize]"), null);
});
