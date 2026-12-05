import { MODULE_ID } from "../config.js";
import { t } from "./i18n.js";

/**
 * Board lock: the GM freezes a scene's board for players (during a revelation, at the
 * end of a session...). Players still see every note, preview it and use focus or
 * search, but cannot create, move, edit, connect or delete anything.
 *
 * Stored as the scene flag `flags.investigation-board.boardLocked`. Enforced in three
 * places: the UI (no drag, no selection, no menus), the collaborative helpers
 * (socket-handler.js), and the GM's socket handler (a player's request is refused).
 * The document pre-hooks below register when this module is imported — main.js imports
 * it first, so a refused change never reaches the undo history.
 */

export function isBoardLocked(scene = globalThis.canvas?.scene) {
  return !!scene?.flags?.[MODULE_ID]?.boardLocked;
}

/** True for a player on a locked board (the GM is never locked out). */
export function isLockedForMe(scene = globalThis.canvas?.scene) {
  return !game.user?.isGM && isBoardLocked(scene);
}

export async function setBoardLocked(locked, scene = canvas?.scene) {
  if (!game.user.isGM || !scene) return;
  await scene.update({ [`flags.${MODULE_ID}.boardLocked`]: !!locked });
}

export function toggleBoardLock(scene = canvas?.scene) {
  return setBoardLocked(!isBoardLocked(scene), scene);
}

let lastWarning = 0;
/** "The GM has locked the board" — at most once every 2 s, so a drag doesn't spam it. */
export function warnLocked() {
  const now = Date.now();
  if (now - lastWarning < 2000) return;
  lastWarning = now;
  ui.notifications?.warn(t("IB.Lock.Blocked"));
}

/** Refuse a change from a locked-out player (true = refused, already warned). */
export function refuseIfLocked(scene = canvas?.scene) {
  if (!isLockedForMe(scene)) return false;
  warnLocked();
  return true;
}

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------
export function updateLockBanner() {
  let banner = document.getElementById("ib-lock-banner");
  if (!isBoardLocked()) { banner?.remove(); return; }
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "ib-lock-banner";
    document.body.appendChild(banner);
  }
  banner.innerHTML = `<i class="fas fa-lock"></i> ${t(game.user.isGM ? "IB.Lock.BannerGM" : "IB.Lock.BannerPlayer")}`;
}

// ---------------------------------------------------------------------------
// Hooks (registered at import)
// ---------------------------------------------------------------------------
function blockLocked(doc, userId) {
  if (!doc?.flags?.[MODULE_ID]?.type) return true;
  if (userId !== game.user.id) return true;
  if (refuseIfLocked(doc.parent ?? canvas?.scene)) return false;
  return true;
}

Hooks.on("preCreateDrawing", (doc, data, options, userId) => blockLocked(doc, userId));
Hooks.on("preUpdateDrawing", (doc, changes, options, userId) => blockLocked(doc, userId));
Hooks.on("preDeleteDrawing", (doc, options, userId) => blockLocked(doc, userId));

Hooks.on("updateScene", (scene, changes) => {
  if (changes.flags?.[MODULE_ID]?.boardLocked === undefined) return;
  if (scene !== canvas?.scene && scene?.id !== canvas?.scene?.id) return;
  updateLockBanner();
  // Players lose (or regain) drag and selection: drop what they hold
  if (isLockedForMe(scene)) {
    for (const d of canvas.drawings?.controlled ?? []) d.release?.();
  }
  ui.controls?.render?.({ reset: true });
});

Hooks.on("canvasReady", () => updateLockBanner());
