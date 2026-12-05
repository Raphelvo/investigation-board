import { MODULE_ID } from "../config.js";
import { collaborativeUpdate } from "../utils/socket-handler.js";

/**
 * Small floating palette to recolor (or remove) one connection string.
 * Shown right after a string is pulled, and on right-click on an existing string.
 */

const SWATCHES = [
  "#d62828", "#f77f00", "#fcbf49", "#2a9d8f",
  "#1d4ed8", "#7b2cbf", "#ec4899", "#111111", "#f5f5f5",
];
const AUTO_HIDE_MS = 5000;

// Last pointer position, so the palette can open where the string was just finished.
let lastPointer = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
window.addEventListener("pointermove", (e) => { lastPointer = { x: e.clientX, y: e.clientY }; }, { passive: true });

let current = null; // { el, cleanup }

export function closeYarnPalette() {
  current?.cleanup();
  current = null;
}

function liveConnections(sourceId) {
  const doc = canvas.scene?.drawings.get(sourceId);
  return { doc, connections: (doc?.flags?.[MODULE_ID]?.connections || []).slice() };
}

async function setColor(sourceId, targetId, color) {
  const { connections } = liveConnections(sourceId);
  const i = connections.findIndex((c) => c.targetId === targetId);
  if (i < 0) return;
  connections[i] = { ...connections[i], color };
  await collaborativeUpdate(sourceId, { [`flags.${MODULE_ID}.connections`]: connections });
}

async function removeString(sourceId, targetId) {
  const { connections } = liveConnections(sourceId);
  const next = connections.filter((c) => c.targetId !== targetId);
  if (next.length === connections.length) return;
  await collaborativeUpdate(sourceId, { [`flags.${MODULE_ID}.connections`]: next });
}

/**
 * @param {object} opts
 * @param {string} opts.sourceId   Drawing id holding the connection
 * @param {string} opts.targetId   Connection target id
 * @param {number} [opts.clientX]  Screen position (defaults to the last pointer position)
 * @param {number} [opts.clientY]
 * @param {boolean} [opts.allowRemove]  Show a "remove string" button
 * @param {boolean} [opts.autoHide]     Close after a few seconds unless hovered
 */
export function showYarnPalette({ sourceId, targetId, clientX, clientY, allowRemove = false, autoHide = false }) {
  closeYarnPalette();
  const { connections } = liveConnections(sourceId);
  const conn = connections.find((c) => c.targetId === targetId);
  if (!conn) return;

  let timer = null;
  let keepOpen = false;
  const disarm = () => clearTimeout(timer);

  const el = document.createElement("div");
  el.className = "ib-yarn-palette";
  el.style.left = `${(clientX ?? lastPointer.x) + 12}px`;
  el.style.top = `${(clientY ?? lastPointer.y) + 12}px`;

  const pick = async (color) => {
    closeYarnPalette();
    await setColor(sourceId, targetId, color);
  };

  for (const color of SWATCHES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ib-yarn-swatch";
    if ((conn.color || "").toLowerCase() === color) b.classList.add("active");
    b.style.background = color;
    b.addEventListener("click", () => pick(color));
    el.appendChild(b);
  }

  const custom = document.createElement("input");
  custom.type = "color";
  custom.className = "ib-yarn-custom";
  custom.value = /^#[0-9a-f]{6}$/i.test(conn.color || "") ? conn.color : "#ff0000";
  custom.dataset.ibTip = "Other color";
  custom.addEventListener("change", () => pick(custom.value));
  // The system color dialog lives outside the page: keep the palette open meanwhile
  custom.addEventListener("click", () => { keepOpen = true; disarm(); });
  el.appendChild(custom);

  if (allowRemove) {
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ib-yarn-remove";
    del.dataset.ibTip = "Remove string";
    del.innerHTML = '<i class="fas fa-trash"></i>';
    del.addEventListener("click", async () => {
      closeYarnPalette();
      await removeString(sourceId, targetId);
    });
    el.appendChild(del);
  }

  document.body.appendChild(el);

  // Keep it on screen
  const r = el.getBoundingClientRect();
  if (r.right > window.innerWidth - 8) el.style.left = `${window.innerWidth - r.width - 8}px`;
  if (r.bottom > window.innerHeight - 8) el.style.top = `${window.innerHeight - r.height - 8}px`;

  const arm = () => { if (autoHide && !keepOpen) timer = setTimeout(closeYarnPalette, AUTO_HIDE_MS); };
  el.addEventListener("pointerenter", disarm);
  el.addEventListener("pointerleave", arm);
  arm();

  // Close on a click elsewhere or Escape. Registered on the next tick so the click
  // that opened the palette doesn't close it straight away.
  const onDown = (e) => { if (!el.contains(e.target)) closeYarnPalette(); };
  const onKey = (e) => { if (e.key === "Escape") closeYarnPalette(); };
  const t = setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);

  current = {
    el,
    cleanup() {
      clearTimeout(t);
      disarm();
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      el.remove();
    },
  };
}
