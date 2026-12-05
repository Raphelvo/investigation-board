import { MODULE_ID } from "../config.js";
import { isBoardHidden } from "./connection-manager.js";
import { t } from "../utils/i18n.js";

/**
 * Search the board (Ctrl + F, or the toolbar magnifier): type a word, every note that
 * contains it is outlined and the view moves to the first one; Enter / Shift + Enter go
 * to the next / previous. Escape or × closes. Client-only, nothing is saved.
 * Searched: the note's text, a document's title and body, a timeline's or checklist's
 * lines; for the GM also the name of the linked document. Case and accents ignored.
 * Players never find notes hidden from them.
 */

const PANEL_ID = "ib-board-search";
let matches = [];     // placeables
let current = -1;
let gfx = null;

/** Lower case, no accents, no HTML: "Élise" and "elise" match. */
export function normalize(text) {
  return String(text ?? "")
    .replace(/<[^>]*>/g, " ")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function noteSearchText(doc) {
  const f = doc.flags?.[MODULE_ID] ?? {};
  const parts = [f.text, f.title];
  if (game.user.isGM && f.linkedObject) parts.push(/\{([^}]*)\}/.exec(f.linkedObject)?.[1]);
  return normalize(parts.filter(Boolean).join("\n"));
}

/** Matching notes, top to bottom then left to right. */
export function searchNotes(query) {
  const q = normalize(query).trim();
  if (!q) return [];
  return (canvas.drawings?.placeables ?? [])
    .filter(p => p.document.flags?.[MODULE_ID]?.type)
    .filter(p => game.user.isGM || !isBoardHidden(p))
    .filter(p => noteSearchText(p.document).includes(q))
    .sort((a, b) => (a.document.y - b.document.y) || (a.document.x - b.document.x));
}

// ---------------------------------------------------------------------------
// Highlight
// ---------------------------------------------------------------------------
function clearHighlight() {
  if (gfx && !gfx.destroyed) {
    gfx.parent?.removeChild(gfx);
    gfx.destroy();
  }
  gfx = null;
}

function corners(doc) {
  const { x, y, rotation } = doc;
  const { width: w, height: h } = doc.shape;
  const cx = x + w / 2, cy = y + h / 2;
  const a = (rotation ?? 0) * Math.PI / 180;
  const pad = 8;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const lx = sx * (w / 2 + pad), ly = sy * (h / 2 + pad);
    return [cx + lx * Math.cos(a) - ly * Math.sin(a), cy + lx * Math.sin(a) + ly * Math.cos(a)];
  }).flat();
}

function drawHighlight() {
  if (!matches.length) { clearHighlight(); return; }
  const parent = canvas.interface ?? canvas.stage;
  if (!gfx || gfx.destroyed) {
    gfx = new PIXI.Graphics();
    gfx.zIndex = 900;
    gfx.eventMode = "none";
    parent.addChild(gfx);
  }
  gfx.clear();
  const scale = canvas.stage?.scale?.x || 1;
  matches.forEach((p, i) => {
    const on = i === current;
    gfx.lineStyle((on ? 5 : 2.5) / scale, 0xffc400, on ? 1 : 0.8);
    if (on) gfx.beginFill(0xffc400, 0.12);
    gfx.drawPolygon(corners(p.document));
    if (on) gfx.endFill();
  });
}

function panTo(p) {
  const d = p.document;
  canvas.animatePan?.({ x: d.x + d.shape.width / 2, y: d.y + d.shape.height / 2, duration: 350 });
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
export function isSearchOpen() {
  return !!document.getElementById(PANEL_ID);
}

function updateCount(panel) {
  const count = panel.querySelector(".ib-search-count");
  const input = panel.querySelector("input");
  if (!input.value.trim()) count.textContent = "";
  else count.textContent = matches.length ? `${current + 1} / ${matches.length}` : t("IB.Search.None");
  panel.classList.toggle("ib-search-empty", !!input.value.trim() && !matches.length);
}

export function runSearch(query, { pan = true } = {}) {
  matches = searchNotes(query);
  current = matches.length ? 0 : -1;
  drawHighlight();
  if (pan && matches.length) panTo(matches[0]);
  const panel = document.getElementById(PANEL_ID);
  if (panel) updateCount(panel);
  return matches;
}

export function stepSearch(dir = 1) {
  if (!matches.length) return null;
  current = (current + dir + matches.length) % matches.length;
  drawHighlight();
  panTo(matches[current]);
  const panel = document.getElementById(PANEL_ID);
  if (panel) updateCount(panel);
  return matches[current];
}

export function closeSearch() {
  document.getElementById(PANEL_ID)?.remove();
  matches = [];
  current = -1;
  clearHighlight();
}

export function openSearch() {
  let panel = document.getElementById(PANEL_ID);
  if (panel) {
    panel.querySelector("input")?.select();
    return panel;
  }
  panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.innerHTML = `
    <i class="fas fa-magnifying-glass"></i>
    <input type="search" placeholder="${t("IB.Search.Placeholder")}" autocomplete="off" spellcheck="false">
    <span class="ib-search-count"></span>
    <button type="button" class="ib-search-prev" data-ib-tip="${t("IB.Search.Previous")}"><i class="fas fa-chevron-up"></i></button>
    <button type="button" class="ib-search-next" data-ib-tip="${t("IB.Search.Next")}"><i class="fas fa-chevron-down"></i></button>
    <button type="button" class="ib-search-close" aria-label="${t("IB.Common.Close")}"><i class="fas fa-times"></i></button>`;
  document.body.appendChild(panel);
  const input = panel.querySelector("input");
  input.addEventListener("input", () => runSearch(input.value));
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();   // board shortcuts (F, Ctrl+Z...) don't fire while typing
    if (e.key === "Enter") { e.preventDefault(); stepSearch(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
  });
  panel.querySelector(".ib-search-prev").addEventListener("click", () => stepSearch(-1));
  panel.querySelector(".ib-search-next").addEventListener("click", () => stepSearch(1));
  panel.querySelector(".ib-search-close").addEventListener("click", () => closeSearch());
  input.focus();
  return panel;
}

export function toggleSearch() {
  if (isSearchOpen()) closeSearch(); else openSearch();
}

// Keep the outlines right while the board changes; a new scene closes the search.
const refresh = foundry.utils.debounce(() => {
  if (!isSearchOpen()) return;
  const input = document.querySelector(`#${PANEL_ID} input`);
  const keep = matches[current]?.id;
  matches = searchNotes(input?.value ?? "");
  current = Math.max(0, matches.findIndex(p => p.id === keep));
  if (!matches.length) current = -1;
  drawHighlight();
  const panel = document.getElementById(PANEL_ID);
  if (panel) updateCount(panel);
}, 100);

export function registerSearch() {
  Hooks.on("updateDrawing", refresh);
  Hooks.on("createDrawing", refresh);
  Hooks.on("deleteDrawing", refresh);
  Hooks.on("canvasReady", closeSearch);
}
