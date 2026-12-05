import { MODULE_ID } from "../config.js";
import { collaborativeUpdate, collaborativeCreate, collaborativeDelete } from "./socket-handler.js";
import { t } from "../utils/i18n.js";

/**
 * Undo for the board (Ctrl+Z, or the toolbar button). Each user undoes their own
 * changes to notes on the current scene: notes created, moved, resized, turned,
 * edited, strings added or recoloured, notes deleted.
 *
 * Changes are recorded from the document hooks of the user who made them. A player's
 * change done by the GM's client (socket route) is recorded on the player's side:
 * the GM's call carries `ibProxyFor`, and the player's own requests made without a
 * local update announce themselves with the "investigationBoard.requestedUpdate" hook.
 * Changes made within BATCH_MS of each other form one step (a delete and the clean-up
 * around it, a new note and its first automatic tweaks...). Undoing never records itself
 * (`ibUndo`).
 *
 * The hooks are registered when this module is imported. main.js imports it, and ES
 * imports run before main.js's own body, so these handlers come before main.js's
 * preUpdateDrawing re-route, which returns false and stops later handlers.
 */

export const MAX_STEPS = 50;
export const BATCH_MS = 400;
const DELETE_PREFIX = "-=";

const steps = [];          // [{ sceneId, at, entries: [...] }]
const redoSteps = [];      // undone steps, as their inverses, for redo
let undoing = false;

const isNote = (doc) => !!doc?.flags?.[MODULE_ID]?.type;

/** Flatten an update into "a.b.c" keys, keeping arrays (connections) whole. */
export function flattenChanges(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (k === "_id") continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flattenChanges(v, key, out);
    else out[key] = v;
  }
  return out;
}

const getPath = (obj, path) => path.split(".").reduce((o, p) => (o == null ? undefined : o[p]), obj);
const clone = (v) => (v === undefined ? undefined : foundry.utils.deepClone(v));

/** The values an update is about to replace, ready to be written back. */
export function beforeValues(doc, changes) {
  const before = {};
  for (const key of Object.keys(flattenChanges(changes))) {
    if (key.split(".").some((p) => p.startsWith(DELETE_PREFIX))) continue;
    const old = getPath(doc._source ?? doc, key) ?? getPath(doc, key);
    if (old === undefined) {
      // The field didn't exist: undo removes it again
      const parts = key.split(".");
      parts[parts.length - 1] = DELETE_PREFIX + parts.at(-1);
      before[parts.join(".")] = null;
    } else {
      before[key] = clone(old);
    }
  }
  return before;
}

function record(entry) {
  if (undoing) return;
  redoSteps.length = 0;    // a new change ends the redo chain
  const sceneId = entry.sceneId ?? canvas.scene?.id;
  const now = Date.now();
  const last = steps.at(-1);
  if (last && last.sceneId === sceneId && now - last.at <= BATCH_MS) {
    last.entries.push(entry);
    last.at = now;
  } else {
    steps.push({ sceneId, at: now, entries: [entry] });
    if (steps.length > MAX_STEPS) steps.shift();
  }
  Hooks.callAll("investigationBoard.historyChanged", steps.length);
}

const sceneOf = (doc) => doc?.parent?.id ?? canvas.scene?.id;
const mine = (userId, options) =>
  (userId === game.user.id && !options?.ibProxyFor) || options?.ibProxyFor === game.user.id;

export function recordUpdate(doc, changes) {
  if (!isNote(doc)) return;
  const before = beforeValues(doc, changes);
  if (!Object.keys(before).length) return;
  record({ type: "update", id: doc.id, sceneId: sceneOf(doc), before });
}

Hooks.on("preUpdateDrawing", (doc, changes, options, userId) => {
  if (options?.ibUndo || options?.ibProxyFor || userId !== game.user.id) return;
  recordUpdate(doc, changes);
});
Hooks.on("investigationBoard.requestedUpdate", (doc, changes) => recordUpdate(doc, changes));

Hooks.on("createDrawing", (doc, options, userId) => {
  if (options?.ibUndo || !isNote(doc)) return;
  const forMe = options?.ibRequestingUser ? options.ibRequestingUser === game.user.id : userId === game.user.id;
  if (forMe) record({ type: "create", id: doc.id, sceneId: sceneOf(doc) });
});

Hooks.on("deleteDrawing", (doc, options, userId) => {
  if (options?.ibUndo || !isNote(doc) || !mine(userId, options)) return;
  const data = doc.toObject ? doc.toObject() : foundry.utils.deepClone(doc);
  record({ type: "delete", id: doc.id, sceneId: sceneOf(doc), data });
});

/** Number of steps that can be undone on the current scene. */
export function undoCount() {
  return steps.filter((s) => s.sceneId === canvas.scene?.id).length;
}

/** Number of undone steps that can be redone on the current scene. */
export function redoCount() {
  return redoSteps.filter((s) => s.sceneId === canvas.scene?.id).length;
}

/** Forget everything (scene change, tests). */
export function clearHistory() {
  steps.length = 0;
  redoSteps.length = 0;
  Hooks.callAll("investigationBoard.historyChanged", 0);
}

/** The values that `changes` would overwrite on `doc`, "-=key" deletions included. */
function currentValuesFor(doc, changes) {
  const out = {};
  for (const key of Object.keys(changes)) {
    const parts = key.split(".");
    const last = parts.at(-1);
    if (last.startsWith(DELETE_PREFIX)) {
      parts[parts.length - 1] = last.slice(DELETE_PREFIX.length);
      const real = parts.join(".");
      const value = getPath(doc._source ?? doc, real) ?? getPath(doc, real);
      if (value !== undefined) out[real] = clone(value);
    } else {
      Object.assign(out, beforeValues(doc, { [key]: changes[key] }));
    }
  }
  return out;
}

/**
 * Replay one step's entries in reverse and return the step that would undo it again
 * (update ↔ old values, create ↔ delete, delete ↔ re-create with the same id).
 */
async function applyStep(step) {
  const inverse = [];
  undoing = true;
  try {
    for (const entry of [...step.entries].reverse()) {
      const doc = canvas.scene.drawings.get(entry.id);
      if (entry.type === "update") {
        if (!doc) continue;
        inverse.unshift({ type: "update", id: entry.id, sceneId: step.sceneId, before: currentValuesFor(doc, entry.before) });
        await collaborativeUpdate(entry.id, entry.before, null, { ibUndo: true });
      } else if (entry.type === "create") {
        if (!doc) continue;
        inverse.unshift({ type: "delete", id: entry.id, sceneId: step.sceneId, data: doc.toObject ? doc.toObject() : foundry.utils.deepClone(doc) });
        await collaborativeDelete(entry.id, null, { ibUndo: true });
      } else if (entry.type === "delete") {
        if (doc) continue;
        inverse.unshift({ type: "create", id: entry.id, sceneId: step.sceneId });
        await collaborativeCreate(entry.data, { keepId: true, ibUndo: true, skipAutoOpen: true });
      }
    }
  } finally {
    undoing = false;
  }
  return { sceneId: step.sceneId, at: Date.now(), entries: inverse };
}

function stepLabel(step, inverse = false) {
  const kinds = new Set(step.entries.map((e) => e.type));
  // Labels describe the user's original change
  const del = inverse ? kinds.has("create") : kinds.has("delete");
  const add = inverse ? kinds.has("delete") : kinds.has("create");
  return del ? STEP_LABEL.delete : add ? STEP_LABEL.create : STEP_LABEL.update;
}

function takeLatest(stack) {
  const sceneId = canvas.scene?.id;
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].sceneId === sceneId) return stack.splice(i, 1)[0];
  }
  return null;
}

const STEP_LABEL = { create: "IB.Undo.NewNote", delete: "IB.Undo.DeletedNote", update: "IB.Undo.Change" };

/** Undo the latest step on the current scene. Returns false when there is nothing to undo. */
export async function undo() {
  const step = takeLatest(steps);
  if (!step) return false;
  const inverse = await applyStep(step);
  if (inverse.entries.length) redoSteps.push(inverse);
  ui.notifications?.info(t("IB.Undo.Undone", { what: t(stepLabel(step)) }));
  Hooks.callAll("investigationBoard.historyChanged", steps.length);
  return true;
}

/** Redo the latest undone step on the current scene. Returns false when there is nothing to redo. */
export async function redo() {
  const step = takeLatest(redoSteps);
  if (!step) return false;
  const inverse = await applyStep(step);
  if (inverse.entries.length) {
    steps.push(inverse);
    if (steps.length > MAX_STEPS) steps.shift();
  }
  ui.notifications?.info(t("IB.Undo.Redone", { what: t(stepLabel(step, true)) }));
  Hooks.callAll("investigationBoard.historyChanged", steps.length);
  return true;
}

Hooks.on("canvasReady", () => {
  // Steps of other scenes stay (undo works again when you come back), but cap the total
  while (steps.length > MAX_STEPS) steps.shift();
});
