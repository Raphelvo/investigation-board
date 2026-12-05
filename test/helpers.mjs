// Shared setup for tests: boot the module once, then build notes on the mock canvas.
import { MockDrawingDocument, resetCanvas, settings } from "./foundry-mock.mjs";

export const MODULE_ID = "investigation-board";

let booted = false;
/** Import main.js and run Foundry's init hook once (registers settings, classes...). */
export async function boot() {
  if (booted) return;
  await import("../scripts/main.js");
  await Hooks.callAll("init");
  booted = true;
}

/** Fresh canvas and default settings, before each test. */
export function freshBoard() {
  settings.reset();
  document.body.innerHTML = "";
  return resetCanvas();
}

/** Put a note on the canvas and return its placeable (a real CustomDrawing). */
export async function addNote({ type = "sticky", x = 100, y = 100, width, height, rotation = 0, locked = false, flags = {} } = {}) {
  const { CustomDrawing } = await import("../scripts/canvas/custom-drawing.js");
  const { getNoteDimensions } = await import("../scripts/utils/creation-utils.js");
  const dims = getNoteDimensions(type);
  const doc = new MockDrawingDocument({
    x, y, rotation, locked,
    shape: { width: width ?? dims.width, height: height ?? dims.height },
    flags: { [MODULE_ID]: { type, text: "", ...flags } },
  });
  const placeable = new CustomDrawing(doc);
  canvas.drawings.placeables.push(placeable);
  return placeable;
}

/** A wheel event aimed at the board's canvas element. */
export function wheel({ x, y, deltaY = -100, deltaX = 0, altKey = true, shiftKey = false }) {
  const e = new window.MouseEvent("wheel", { clientX: x, clientY: y, altKey, shiftKey, bubbles: true, cancelable: true });
  Object.defineProperty(e, "deltaY", { value: deltaY });
  Object.defineProperty(e, "deltaX", { value: deltaX });
  canvas.app.view.dispatchEvent(e);
  return e;
}

/** A PIXI-like pointer event at world/screen point (x, y) (the mock maps 1:1). */
export function pixiEvent(x, y, extra = {}) {
  return {
    global: { x, y },
    nativeEvent: { clientX: x, clientY: y },
    getLocalPosition: () => ({ x, y }),
    stopPropagation() { this.stopped = true; },
    ...extra,
  };
}

export const flush = () => new Promise((r) => setImmediate(r));
