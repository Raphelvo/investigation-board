import { MODULE_ID } from "../config.js";
import { InvestigationBoardState } from "../state.js";
import { t } from "../utils/i18n.js";

/**
 * Focus mode (per client): one note and its neighbours up to N strings away stay
 * bright, everything else on the board fades. Ctrl + wheel adds or removes a rank,
 * Escape (or the × on the banner) leaves.
 *
 * Rank 0 = the note alone, rank 1 = + the notes tied to it, rank 2 = + theirs, ...
 * Strings count in both directions. Nothing is saved: other users are not affected.
 */

export const MAX_RANK = 10;
export const DIM_ALPHA = 0.15;

let focus = null;     // { id, rank }
let cache = null;     // Set of drawing ids in focus

export function getFocus() {
  return focus ? { ...focus } : null;
}

export function isFocusActive() {
  return !!focus;
}

/** Ids of the notes kept bright: breadth-first over strings, `rank` steps deep. */
export function computeFocusSet(startId, rank, placeables = canvas.drawings?.placeables ?? []) {
  const adjacency = new Map();
  const link = (a, b) => {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    adjacency.get(a).add(b);
  };
  for (const p of placeables) {
    const data = p.document.flags?.[MODULE_ID];
    for (const conn of data?.connections ?? []) {
      link(p.document.id, conn.targetId);
      link(conn.targetId, p.document.id);
    }
  }
  const seen = new Set([startId]);
  let frontier = [startId];
  for (let step = 0; step < rank && frontier.length; step++) {
    const next = [];
    for (const id of frontier) {
      for (const n of adjacency.get(id) ?? []) {
        if (!seen.has(n)) { seen.add(n); next.push(n); }
      }
    }
    frontier = next;
  }
  return seen;
}

function focusSet() {
  if (!focus) return null;
  cache ??= computeFocusSet(focus.id, focus.rank);
  return cache;
}

/** True when focus mode is on and this note is outside it. */
export function isFocusDimmed(drawingOrId) {
  const set = focusSet();
  if (!set) return false;
  const id = typeof drawingOrId === "string" ? drawingOrId : drawingOrId?.document?.id;
  return !set.has(id);
}

/** True when focus mode is on and the string between these two notes is outside it. */
export function isConnectionDimmed(sourceId, targetId) {
  const set = focusSet();
  return !!set && !(set.has(sourceId) && set.has(targetId));
}

/** Drop the cached set (strings or notes changed). */
export function invalidateFocus() {
  cache = null;
}

async function redrawBoard() {
  cache = null;
  for (const p of canvas.drawings?.placeables ?? []) p.renderFlags?.set({ refreshState: true });
  const { requestGlobalRedraw } = await import("./connection-manager.js");
  requestGlobalRedraw();
  updateBanner();
}

export function setFocus(drawingId, rank = focus?.rank ?? 1) {
  if (!canvas.drawings?.get(drawingId)) return;
  focus = { id: drawingId, rank: Math.clamp(rank, 0, MAX_RANK) };
  return redrawBoard();
}

export function clearFocus() {
  if (!focus) return;
  focus = null;
  return redrawBoard();
}

export function changeFocusRank(delta) {
  if (!focus) return;
  const rank = Math.clamp(focus.rank + delta, 0, MAX_RANK);
  if (rank === focus.rank) return;
  focus.rank = rank;
  return redrawBoard();
}

/** Focus the note under the cursor (or the selected one); again on the same note leaves. */
export function toggleFocusOnHovered() {
  const target = canvas.drawings?.hover ?? canvas.drawings?.controlled?.[0];
  if (!target?.document?.flags?.[MODULE_ID]?.type) return false;
  if (focus?.id === target.document.id) clearFocus();
  else setFocus(target.document.id);
  return true;
}

// ---------------------------------------------------------------------------
// Banner: what is focused, the rank, and how to change or leave
// ---------------------------------------------------------------------------
function noteLabel(id) {
  const doc = canvas.drawings?.get(id)?.document;
  const data = doc?.flags?.[MODULE_ID];
  const text = (data?.type === "document" ? data.title : data?.text) || doc?.name || t("IB.Sheet.Note");
  return text.split("\n")[0].slice(0, 40);
}

export function updateBanner() {
  let el = document.getElementById("ib-focus-banner");
  if (!focus) { el?.remove(); return; }
  if (!el) {
    el = document.createElement("div");
    el.id = "ib-focus-banner";
    el.innerHTML = `<i class="fas fa-bullseye"></i> <span class="ib-focus-name"></span>
      <span class="ib-focus-rank"></span>
      <span class="ib-focus-hint">${t("IB.Focus.Hint")}</span>
      <button type="button" class="ib-focus-close" data-ib-tip="${t("IB.Focus.Exit")}"><i class="fas fa-times"></i></button>`;
    el.querySelector(".ib-focus-close").addEventListener("click", () => clearFocus());
    document.body.appendChild(el);
  }
  el.querySelector(".ib-focus-name").textContent = noteLabel(focus.id);
  el.querySelector(".ib-focus-rank").textContent = t("IB.Focus.Rank", { n: focus.rank });
}

// ---------------------------------------------------------------------------
// Ctrl + wheel while focused: change the rank (instead of Foundry's rotate/zoom)
// ---------------------------------------------------------------------------
function onWheel(event) {
  if (!focus || !(event.ctrlKey || event.metaKey) || event.altKey) return;
  if (!InvestigationBoardState.isActive || event.target !== canvas.app?.view) return;
  const delta = event.deltaY || event.deltaX;
  if (!delta) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  changeFocusRank(delta < 0 ? 1 : -1);
}

export function registerFocus() {
  window.addEventListener("wheel", onWheel, { capture: true, passive: false });
  // A new scene, or the focused note going away, ends focus mode
  Hooks.on("canvasReady", () => { focus = null; cache = null; updateBanner(); });
  Hooks.on("deleteDrawing", (doc) => { if (doc.id === focus?.id) clearFocus(); else invalidateFocus(); });
  Hooks.on("updateDrawing", (doc, changes) => {
    if (changes.flags?.[MODULE_ID]?.connections !== undefined && focus) redrawBoard();
  });
}
