import { MODULE_ID } from "../config.js";
import { collaborativeUpdate } from "../utils/socket-handler.js";

/**
 * Lining notes up.
 * - Magnet: while dragging, the dragged note snaps (within a few screen pixels) to the
 *   edges and centres of the other notes, and a guide line shows what it lined up with.
 *   Shift (Foundry's "no snapping" key) or the client setting `snapNotes` turns it off.
 * - Align / Distribute: note menu entries for two notes or more selected.
 * Bounds are axis-aligned (x, y, width, height), rotation ignored: a slightly tilted
 * note still lines up by its frame, which is what the eye expects on a board.
 */

export const SNAP_SCREEN_PX = 8;

const rectOf = (doc, x = doc.x, y = doc.y) => ({ x, y, w: doc.shape.width, h: doc.shape.height });
const xs = (r) => [r.x, r.x + r.w / 2, r.x + r.w];
const ys = (r) => [r.y, r.y + r.h / 2, r.y + r.h];

/**
 * Best snap of a moving rectangle against others.
 * @returns {{dx:number, dy:number, guides:Array<{x1,y1,x2,y2}>}}
 */
export function computeSnap(moving, others, threshold) {
  let best = { x: null, y: null };
  for (const o of others) {
    for (const mx of xs(moving)) for (const ox of xs(o)) {
      const d = ox - mx;
      if (Math.abs(d) <= threshold && (best.x === null || Math.abs(d) < Math.abs(best.x.d))) best.x = { d, at: ox, o };
    }
    for (const my of ys(moving)) for (const oy of ys(o)) {
      const d = oy - my;
      if (Math.abs(d) <= threshold && (best.y === null || Math.abs(d) < Math.abs(best.y.d))) best.y = { d, at: oy, o };
    }
  }
  const dx = best.x?.d ?? 0, dy = best.y?.d ?? 0;
  const snapped = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const guides = [];
  if (best.x) {
    const o = best.x.o;
    guides.push({ x1: best.x.at, y1: Math.min(snapped.y, o.y), x2: best.x.at, y2: Math.max(snapped.y + snapped.h, o.y + o.h) });
  }
  if (best.y) {
    const o = best.y.o;
    guides.push({ x1: Math.min(snapped.x, o.x), y1: best.y.at, x2: Math.max(snapped.x + snapped.w, o.x + o.w), y2: best.y.at });
  }
  return { dx, dy, guides };
}

// ---------------------------------------------------------------------------
// Magnet during a drag (called from CustomDrawing's drag hooks)
// ---------------------------------------------------------------------------
let guideGfx = null;

export function clearGuides() {
  if (guideGfx && !guideGfx.destroyed) {
    guideGfx.parent?.removeChild(guideGfx);
    guideGfx.destroy();
  }
  guideGfx = null;
}

function drawGuides(guides) {
  if (!guides.length) { clearGuides(); return; }
  const parent = canvas.interface ?? canvas.stage;
  if (!guideGfx || guideGfx.destroyed) {
    guideGfx = new PIXI.Graphics();
    guideGfx.zIndex = 1000;
    guideGfx.eventMode = "none";
    parent.addChild(guideGfx);
  }
  guideGfx.clear();
  const width = 1.5 / (canvas.stage?.scale?.x || 1);
  guideGfx.lineStyle(width, 0xff3fa4, 0.95);
  for (const g of guides) {
    guideGfx.moveTo(g.x1, g.y1);
    guideGfx.lineTo(g.x2, g.y2);
  }
  return guideGfx;
}

function snapEnabled(event) {
  const native = event?.data?.originalEvent ?? event?.interactionData?.originalEvent ?? event?.nativeEvent ?? event;
  if (native?.shiftKey) return false;
  try { return game.settings.get(MODULE_ID, "snapNotes") !== false; } catch { return true; }
}

const cloneDoc = (c) => c.document;
function setCloneXY(c, x, y) {
  const d = cloneDoc(c);
  if (typeof d.updateSource === "function") d.updateSource({ x, y });
  else { d.x = x; d.y = y; }
  c.renderFlags?.set?.({ refreshPosition: true });
}

/**
 * After Foundry placed the drag previews (clones) for this move: shift them all so the
 * note under the cursor lines up with a neighbour, and show the guide.
 */
export function snapDragPreview(placeable, event) {
  const clones = event?.interactionData?.clones;
  if (!Array.isArray(clones) || !clones.length || !snapEnabled(event)) { clearGuides(); return null; }
  const lead = clones.find(c => (c._original ?? c.original) === placeable) ?? clones[0];
  const dragged = new Set(clones.map(c => (c._original ?? c.original)?.id ?? c.document?.id));
  dragged.add(placeable.id);
  const others = canvas.drawings.placeables
    .filter(p => !dragged.has(p.id) && p.visible !== false)
    .filter(p => { const type = p.document.flags?.[MODULE_ID]?.type; return type && type !== "pin"; })
    .map(p => rectOf(p.document));
  const ld = cloneDoc(lead);
  const threshold = SNAP_SCREEN_PX / (canvas.stage?.scale?.x || 1);
  const snap = computeSnap(rectOf(ld, ld.x, ld.y), others, threshold);
  if (snap.dx || snap.dy) {
    for (const c of clones) setCloneXY(c, cloneDoc(c).x + snap.dx, cloneDoc(c).y + snap.dy);
  }
  drawGuides(snap.guides);
  return snap;
}

/**
 * Foundry versions that build the drop updates from the drag offset rather than the
 * previews: put the previews' (snapped) positions back into the updates.
 */
export function applySnappedPositions(updates, event) {
  const clones = event?.interactionData?.clones;
  if (!Array.isArray(updates) || !Array.isArray(clones)) return updates;
  const byId = new Map(clones.map(c => [(c._original ?? c.original)?.id, cloneDoc(c)]));
  for (const u of updates) {
    const d = byId.get(u?._id);
    if (!d) continue;
    if ("x" in u) u.x = d.x;
    if ("y" in u) u.y = d.y;
  }
  return updates;
}

// ---------------------------------------------------------------------------
// Align / Distribute
// ---------------------------------------------------------------------------
export const ALIGN_MODES = ["left", "hcenter", "right", "top", "vmiddle", "bottom"];
export const DISTRIBUTE_MODES = ["hspace", "vspace"];

/** The notes the menu acts on: the selected board notes, if this note is among them. */
export function alignTargets(placeable) {
  const sel = (canvas.drawings?.controlled ?? []).filter(p => p.document.flags?.[MODULE_ID]?.type);
  return sel.includes(placeable) && sel.length >= 2 ? sel : [];
}

/** New {x} or {y} for each note; returns [[id, change]] (unchanged notes left out). */
export function arrangeChanges(docs, mode) {
  const live = docs.filter(d => !d.locked);
  if (live.length < 2) return [];
  const rs = live.map(d => ({ d, ...rectOf(d) }));
  const minX = Math.min(...rs.map(r => r.x)), maxX = Math.max(...rs.map(r => r.x + r.w));
  const minY = Math.min(...rs.map(r => r.y)), maxY = Math.max(...rs.map(r => r.y + r.h));
  const out = [];
  const set = (r, key, v) => { v = Math.round(v); if (v !== Math.round(r[key])) out.push([r.d.id, { [key]: v }]); };
  switch (mode) {
    case "left":    rs.forEach(r => set(r, "x", minX)); break;
    case "right":   rs.forEach(r => set(r, "x", maxX - r.w)); break;
    case "hcenter": rs.forEach(r => set(r, "x", (minX + maxX) / 2 - r.w / 2)); break;
    case "top":     rs.forEach(r => set(r, "y", minY)); break;
    case "bottom":  rs.forEach(r => set(r, "y", maxY - r.h)); break;
    case "vmiddle": rs.forEach(r => set(r, "y", (minY + maxY) / 2 - r.h / 2)); break;
    case "hspace": case "vspace": {
      if (rs.length < 3) break;
      const horiz = mode === "hspace";
      const [pos, size, lo, hi] = horiz ? ["x", "w", minX, maxX] : ["y", "h", minY, maxY];
      const sorted = [...rs].sort((a, b) => (a[pos] + a[size] / 2) - (b[pos] + b[size] / 2));
      const gap = (hi - lo - sorted.reduce((s, r) => s + r[size], 0)) / (sorted.length - 1);
      let at = lo;
      for (const r of sorted) { set(r, pos, at); at += r[size] + gap; }
      break;
    }
  }
  return out;
}

export async function arrangeNotes(placeables, mode) {
  const changes = arrangeChanges(placeables.map(p => p.document), mode);
  // A frame among them still carries its notes (those also selected move on their own)
  await Promise.all(changes.map(([id, change]) => collaborativeUpdate(id, change)));
  return changes;
}
