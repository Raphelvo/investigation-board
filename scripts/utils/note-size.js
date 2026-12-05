import { MODULE_ID } from "../config.js";
import { collaborativeUpdate } from "./socket-handler.js";
import { getNoteDimensions } from "./creation-utils.js";
import { InvestigationBoardState } from "../state.js";
import { isLockedForMe } from "./board-lock.js";

/**
 * Live resizing / rotating of notes: local previews (no database write) plus one commit.
 *
 * A preview edits only this client's copy of the document (updateSource) and redraws
 * the note, so it changes on screen while a slider moves or the wheel turns. The
 * original transform is kept on the placeable (_ibTransformOrig) until the preview is
 * committed or reverted. Before committing, the local copy is put back to the original
 * so the real update carries an actual change (otherwise Foundry's diff finds nothing).
 */

const KEYS = ["width", "height", "x", "y", "rotation"];

function readTransform(doc) {
  return { width: doc.shape.width, height: doc.shape.height, x: doc.x, y: doc.y, rotation: doc.rotation ?? 0 };
}

function toSource(t) {
  const src = {};
  if (t.width !== undefined || t.height !== undefined) src.shape = {};
  if (t.width !== undefined) src.shape.width = Math.round(t.width);
  if (t.height !== undefined) src.shape.height = Math.round(t.height);
  if (t.x !== undefined) src.x = Math.round(t.x);
  if (t.y !== undefined) src.y = Math.round(t.y);
  if (t.rotation !== undefined) src.rotation = Math.round(t.rotation);
  return src;
}

async function redraw(placeable) {
  if (!placeable || placeable.destroyed) return;
  placeable.renderFlags?.set({ refresh: true });
  await placeable.refresh();
}

/** Show the note with a new size / position / rotation on this client only. */
export async function previewNoteTransform(placeable, change) {
  const doc = placeable?.document;
  if (!doc) return;
  if (!placeable._ibTransformOrig) placeable._ibTransformOrig = readTransform(doc);
  doc.updateSource(toSource(change));
  await redraw(placeable);
}

/** The note's transform before any preview started (or its current one). */
export function originalNoteTransform(placeable) {
  return placeable._ibTransformOrig ?? readTransform(placeable.document);
}

/** Undo a preview. With redrawNow false the screen keeps the preview until the next update. */
export async function revertNoteTransform(placeable, { redrawNow = true } = {}) {
  const orig = placeable?._ibTransformOrig;
  if (!orig) return;
  delete placeable._ibTransformOrig;
  placeable.document.updateSource(toSource(orig));
  if (redrawNow) await redraw(placeable);
}

/**
 * Turn the previewed transform into update keys (and drop the preview), without saving.
 * Used by the edit window, which saves it together with the other fields.
 */
export async function takePreviewUpdates(placeable) {
  const orig = placeable?._ibTransformOrig;
  if (!orig) return {};
  const target = readTransform(placeable.document);
  await revertNoteTransform(placeable, { redrawNow: false });
  const updates = {};
  for (const k of KEYS) {
    if (target[k] === orig[k]) continue;
    updates[k === "width" || k === "height" ? `shape.${k}` : k] = target[k];
  }
  return updates;
}

/** Save the previewed transform for everyone. */
export async function commitNoteTransform(placeable) {
  if (!placeable?._ibTransformOrig) return;
  const updates = await takePreviewUpdates(placeable);
  if (Object.keys(updates).length) await collaborativeUpdate(placeable.document.id, updates);
  else await redraw(placeable);
}

// ---------------------------------------------------------------------------
// Alt + mouse wheel over a note: resize it around its centre.
// Alt + Shift + wheel: rotate it.
// ---------------------------------------------------------------------------
const WHEEL_STEP = 1.1;
const ROTATE_STEP = 5;
const MIN_SCALE = 0.25;
const MAX_SCALE = 4;
const COMMIT_DELAY = 400;

function noteUnderPointer(clientX, clientY) {
  const p = canvas.canvasCoordinatesFromClient({ x: clientX, y: clientY });
  const notes = canvas.drawings.placeables.filter((d) => {
    const data = d.document.flags?.[MODULE_ID];
    if (!data?.type || data.type === "pin" || !d.visible || d.document.locked) return false;
    const { x, y, rotation } = d.document;
    const { width, height } = d.document.shape;
    // Test in the note's own (unrotated) frame
    const cx = x + width / 2, cy = y + height / 2;
    const a = -(rotation ?? 0) * Math.PI / 180;
    const dx = p.x - cx, dy = p.y - cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) <= width / 2 && Math.abs(ly) <= height / 2;
  });
  return notes.sort((a, b) => (a.document.sort ?? 0) - (b.document.sort ?? 0)).at(-1) ?? null;
}

function onWheel(event) {
  if (!event.altKey || !InvestigationBoardState.isActive || !canvas?.ready || isLockedForMe()) return;
  if (event.target !== canvas.app?.view) return;
  const placeable = noteUnderPointer(event.clientX, event.clientY);
  if (!placeable) return;

  event.preventDefault();
  event.stopImmediatePropagation();

  // With Shift held, some systems turn the vertical wheel into a horizontal one
  const delta = event.deltaY || event.deltaX;
  if (!delta) return;
  const doc = placeable.document;

  if (event.shiftKey) {
    let rotation = ((doc.rotation ?? 0) + (delta < 0 ? -ROTATE_STEP : ROTATE_STEP)) % 360;
    if (rotation > 180) rotation -= 360;
    if (rotation < -180) rotation += 360;
    previewNoteTransform(placeable, { rotation });
  } else {
    const base = getNoteDimensions(doc.flags[MODULE_ID].type);
    const cur = { width: doc.shape.width, height: doc.shape.height };
    const factor = delta < 0 ? WHEEL_STEP : 1 / WHEEL_STEP;
    const width = Math.min(Math.max(cur.width * factor, base.width * MIN_SCALE), base.width * MAX_SCALE);
    if (Math.abs(width - cur.width) < 1) return;
    const height = cur.height * (width / cur.width);
    const cx = doc.x + cur.width / 2;
    const cy = doc.y + cur.height / 2;
    previewNoteTransform(placeable, { width, height, x: cx - width / 2, y: cy - height / 2 });
  }

  clearTimeout(placeable._ibWheelTimer);
  placeable._ibWheelTimer = setTimeout(() => commitNoteTransform(placeable), COMMIT_DELAY);
}

export function registerWheelResize() {
  window.addEventListener("wheel", onWheel, { capture: true, passive: false });
}
