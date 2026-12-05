import { MODULE_ID } from "../config.js";
import { collaborativeUpdate } from "../utils/socket-handler.js";

/**
 * Frames: a note marked as a frame (`flags.investigation-board.frame = true`, from the
 * note menu) carries the notes lying on it when it moves — a zone with its suspects,
 * a map with its clues.
 *
 * "Lying on it" = the note's centre is inside the frame (rotation-aware) and the note is
 * smaller than the frame. Locked notes stay put.
 *
 * Two mechanisms, so it works however the frame moves:
 * - Dragging the frame: its notes are added to the selection at drag start, so Foundry
 *   drags them along (live, one update), then released again (CustomDrawing drag hooks
 *   call startFrameDrag / endFrameDrag). Alt + drag moves the frame alone.
 * - Any other move (arrow keys, alignment, API, or a Foundry version that drags only the
 *   frame): the preUpdateDrawing hook below moves the notes by the same offset, shortly
 *   after, skipping any note that moved in the same burst (already carried).
 * The hook registers at import (main.js imports this module before its own body, whose
 * preUpdateDrawing returns false for players and would stop later handlers).
 */

export const FRAME_TYPES = ["sticky", "index", "handout", "document", "checklist"];

/** The settle time before a frame's notes follow (lets a whole drag batch arrive). */
export const FRAME_FOLLOW_MS = 50;

export function canBeFrame(doc) {
  return FRAME_TYPES.includes(doc?.flags?.[MODULE_ID]?.type);
}

export function isFrame(doc) {
  return !!doc?.flags?.[MODULE_ID]?.frame && canBeFrame(doc);
}

export function setFrame(doc, on) {
  return collaborativeUpdate(doc.id, { [`flags.${MODULE_ID}.frame`]: !!on });
}

/** Is a world point inside the note's (rotated) rectangle? */
function contains(doc, px, py, x = doc.x, y = doc.y) {
  const { width, height } = doc.shape;
  const a = -(doc.rotation ?? 0) * Math.PI / 180;
  const dx = px - (x + width / 2), dy = py - (y + height / 2);
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= width / 2 && Math.abs(ly) <= height / 2;
}

/**
 * The notes lying on a frame (documents), at the frame's position (x, y) — by default
 * its current one.
 */
export function frameChildren(frameDoc, { x = frameDoc.x, y = frameDoc.y, scene = frameDoc.parent ?? canvas?.scene } = {}) {
  if (!isFrame(frameDoc)) return [];
  const area = frameDoc.shape.width * frameDoc.shape.height;
  const out = [];
  for (const doc of scene?.drawings ?? []) {
    if (doc === frameDoc || doc.id === frameDoc.id) continue;
    if (!doc.flags?.[MODULE_ID]?.type || doc.locked) continue;
    const { width, height } = doc.shape;
    if (width * height >= area) continue;
    if (contains(frameDoc, doc.x + width / 2, doc.y + height / 2, x, y)) out.push(doc);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dragging a frame: add its notes to the selection so Foundry drags them along
// ---------------------------------------------------------------------------
const soloFrames = new Map();   // frame id → time: Alt-dragged, carries nothing

export function startFrameDrag(placeable, event) {
  const doc = placeable.document;
  if (!isFrame(doc)) return;
  const native = event?.data?.originalEvent ?? event?.interactionData?.originalEvent ?? event?.nativeEvent ?? event;
  if (native?.altKey) {
    soloFrames.set(doc.id, Date.now());
    return;
  }
  const added = [];
  for (const child of frameChildren(doc)) {
    const p = canvas.drawings.get(child.id);
    if (!p || p.controlled) continue;
    try {
      if (p.control?.({ releaseOthers: false }) !== false) added.push(p);
    } catch (err) { /* not controllable for this user: the hook moves it after the drop */ }
  }
  placeable._ibFrameAdded = added;
}

export function endFrameDrag(placeable) {
  const added = placeable._ibFrameAdded;
  placeable._ibFrameAdded = null;
  if (!added?.length) return;
  for (const p of added) if (p.controlled) p.release?.();
}

// ---------------------------------------------------------------------------
// Any move: notes follow by the same offset
// ---------------------------------------------------------------------------
const recentMoves = new Map();  // note id → time this client moved it
const pending = [];             // frames that moved, waiting for the burst to settle
let timer = null;

function settle() {
  timer = null;
  const now = Date.now();
  const jobs = pending.splice(0);
  for (const job of jobs) {
    for (const child of job.children) {
      if (job.ids.has(child.id)) continue;
      const moved = recentMoves.get(child.id);
      if (moved && moved >= job.at - FRAME_FOLLOW_MS) continue;     // carried by the same move
      collaborativeUpdate(child.id, { x: child.x + job.dx, y: child.y + job.dy }, job.sceneId, { ibFrameMove: true });
    }
  }
  for (const [id, at] of recentMoves) if (now - at > 2000) recentMoves.delete(id);
  for (const [id, at] of soloFrames) if (now - at > 5000) soloFrames.delete(id);
}

Hooks.on("preUpdateDrawing", (doc, changes, options, userId) => {
  if (userId !== game.user.id) return;
  if (!doc.flags?.[MODULE_ID]?.type) return;
  const hasX = changes.x !== undefined && changes.x !== doc.x;
  const hasY = changes.y !== undefined && changes.y !== doc.y;
  if (!hasX && !hasY) return;
  const now = Date.now();
  recentMoves.set(doc.id, now);

  if (options?.ibUndo || options?.ibFrameMove || options?.ibProxyFor) return;
  if (!isFrame(doc)) return;
  const solo = soloFrames.get(doc.id);
  if (solo) {
    soloFrames.delete(doc.id);
    if (now - solo < 5000) return;
  }
  const children = frameChildren(doc);     // at the frame's position before the move
  if (!children.length) return;
  pending.push({
    at: now,
    ids: new Set([doc.id]),
    sceneId: doc.parent?.id ?? canvas?.scene?.id,
    dx: (changes.x ?? doc.x) - doc.x,
    dy: (changes.y ?? doc.y) - doc.y,
    children: children.map(c => ({ id: c.id, x: c.x, y: c.y })),
  });
  if (!timer) timer = setTimeout(settle, FRAME_FOLLOW_MS);
});
