import { MODULE_ID } from "../config.js";
import { InvestigationBoardState } from "../state.js";
import { createNote, getNoteDimensions } from "../utils/creation-utils.js";
import { getEffectiveScale } from "../utils/helpers.js";
import { t, noteTypeLabel } from "../utils/i18n.js";
import { isLockedForMe } from "../utils/board-lock.js";

/**
 * Create notes where you click, without going to the toolbar:
 * - double-click on an empty spot of the board → a sticky note there;
 * - right-click on an empty spot (no string, no note) → a small menu of note types.
 */

const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_PX = 6;

export const QUICK_TYPES = [
  { type: "sticky", icon: "fa-sticky-note" },
  { type: "photo", icon: "fa-camera-retro" },
  { type: "index", icon: "fa-id-card" },
  { type: "timeline", icon: "fa-timeline" },
  { type: "checklist", icon: "fa-list-check" },
  { type: "handout", icon: "fa-file-image" },
  { type: "media", icon: "fa-cassette-tape" },
  { type: "pin", icon: "fa-thumbtack" },
];

/** True when any note (pins and locked ones included) covers this world point. */
export function noteAt(point) {
  return canvas.drawings.placeables.some((d) => {
    if (!d.document.flags?.[MODULE_ID]?.type || !d.visible) return false;
    const { x, y, rotation } = d.document;
    const { width, height } = d.document.shape;
    const a = -(rotation ?? 0) * Math.PI / 180;
    const dx = point.x - (x + width / 2), dy = point.y - (y + height / 2);
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) <= width / 2 && Math.abs(ly) <= height / 2;
  });
}

/** Create a note of this type centred on a world point. */
export function createNoteAt(type, point) {
  const { width, height } = getNoteDimensions(type);
  const scale = getEffectiveScale();
  return createNote(type, { x: point.x - (width * scale) / 2, y: point.y - (height * scale) / 2 });
}

// ---------------------------------------------------------------------------
// Right-click menu
// ---------------------------------------------------------------------------
export function closeCreateMenu() {
  document.querySelectorAll(".ib-create-menu").forEach((m) => m._ibClose?.() ?? m.remove());
}

export function showCreateMenu(clientX, clientY, point) {
  closeCreateMenu();
  document.querySelectorAll(".ib-context-menu").forEach((m) => m.remove());
  const menu = document.createElement("div");
  menu.className = "ib-context-menu ib-create-menu";
  menu.style.position = "fixed";
  menu.style.left = `${clientX}px`;
  menu.style.top = `${clientY}px`;
  menu.style.zIndex = "10000";

  const title = document.createElement("div");
  title.className = "ib-create-menu-title";
  title.textContent = t("IB.QuickCreate.Title");
  menu.appendChild(title);

  for (const { type, icon } of QUICK_TYPES) {
    const label = noteTypeLabel(type);
    const item = document.createElement("div");
    item.className = "ib-context-menu-item";
    item.dataset.type = type;
    item.innerHTML = `<i class="fas ${icon}"></i> ${label}`;
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
      createNoteAt(type, point);
    });
    menu.appendChild(item);
  }
  document.body.appendChild(menu);

  const onDown = (e) => { if (!menu.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const timer = setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);
  function close() {
    clearTimeout(timer);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    menu.remove();
  }
  menu._ibClose = close;
  return menu;
}

// ---------------------------------------------------------------------------
// Double-click on empty board
// ---------------------------------------------------------------------------
let lastDown = null;

/**
 * Stage pointerdown handler. `canCreate()` lets the connection manager veto it while a
 * string is being pulled or a drag is in progress.
 */
export function onStagePointerDownForQuickCreate(event, canCreate = () => true) {
  if (event.button !== 0 || event.shiftKey || event.altKey || event.ctrlKey) { lastDown = null; return; }
  if (!InvestigationBoardState.isActive || !canCreate() || isLockedForMe()) { lastDown = null; return; }
  const point = event.getLocalPosition(canvas.stage);
  if (noteAt(point)) { lastDown = null; return; }
  const now = Date.now();
  const prev = lastDown;
  lastDown = { at: now, x: event.global.x, y: event.global.y };
  if (prev && now - prev.at <= DOUBLE_CLICK_MS
      && Math.hypot(event.global.x - prev.x, event.global.y - prev.y) <= DOUBLE_CLICK_PX) {
    lastDown = null;
    createNoteAt("sticky", point);
  }
}

/** Forget a half-done double-click (tests, scene change). */
export function resetQuickCreate() { lastDown = null; }
