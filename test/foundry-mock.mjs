/**
 * A stand-in for the parts of Foundry VTT (and PIXI, and the browser) the module
 * touches, so its scripts can be imported and tested under plain Node.
 *
 * - Anything not modelled explicitly is an "auto-stub": a Proxy that can be called,
 *   constructed, extended and read to any depth (foundry.applications.api.X(...)).
 * - What the tests rely on is real: an in-memory settings store, a Hooks recorder,
 *   DrawingDocument-like documents with updateSource()/update(), a canvas with
 *   drawings and coordinate conversion, and a deterministic PIXI text metric.
 *
 * Loaded once per test process with `node --import ./test/foundry-mock.mjs`.
 */
import { JSDOM } from "jsdom";

// Real translations from lang/*.json: localize returns the text (or the key, like Foundry), format fills {x}.
import { readFileSync as __readLang } from "node:fs";
const __langCache = {};
function __loadLang(lang) {
  return (__langCache[lang] ??= JSON.parse(__readLang(new URL(`../lang/${lang}.json`, import.meta.url), "utf8")));
}
export function makeI18n(lang) {
  const i18n = {
    lang,
    translations: __loadLang(lang),
    has: (key) => key in i18n.translations,
    localize: (key) => i18n.translations[key] ?? key,
    format: (key, data = {}) => i18n.localize(key).replace(/\{(\w+)\}/g, (m, k) => (k in data ? String(data[k]) : m)),
  };
  return i18n;
}
export function setLanguage(lang) {
  globalThis.game.i18n.lang = lang;
  globalThis.game.i18n.translations = __loadLang(lang);
}


// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------
const dom = new JSDOM("<!DOCTYPE html><body></body>", { pretendToBeVisual: true });
for (const key of ["window", "document", "HTMLElement", "Element", "Node", "Event",
  "KeyboardEvent", "MouseEvent", "WheelEvent", "PointerEvent", "CustomEvent", "FormData",
  "DOMParser", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"]) {
  if (!(key in globalThis) || key === "window" || key === "document") {
    const value = key === "window" ? dom.window : dom.window[key];
    if (value !== undefined) globalThis[key] = typeof value === "function" && key !== "window" && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
  }
}
// Node has its own FormData/Event classes that can't read jsdom forms: use jsdom's
for (const key of ["FormData", "Event", "CustomEvent"]) globalThis[key] = dom.window[key];
// jsdom has no FontFaceSet
document.fonts = { load: async () => [], ready: Promise.resolve(), check: () => true };
// jsdom has no PointerEvent / WheelEvent constructors with all fields: tests use MouseEvent.
globalThis.innerWidth = dom.window.innerWidth;
globalThis.innerHeight = dom.window.innerHeight;
globalThis.addEventListener = dom.window.addEventListener.bind(dom.window);
globalThis.removeEventListener = dom.window.removeEventListener.bind(dom.window);

// Foundry's Array/Object helpers the module relies on
Math.clamp ??= (n, min, max) => Math.min(Math.max(n, min), max);
Math.toRadians ??= (d) => (d * Math.PI) / 180;
Math.toDegrees ??= (r) => (r * 180) / Math.PI;
Math.normalizeDegrees ??= (d) => ((d % 360) + 360) % 360;
Array.fromRange ??= (n, min = 0) => Array.from({ length: n }, (_, i) => i + min);

/** Foundry-style Collection: a Map with array helpers. */
export class Collection extends Map {
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
  map(fn) { return this.contents.map(fn); }
  some(fn) { return this.contents.some(fn); }
  getName(name) { return this.find((d) => d.name === name); }
  [Symbol.iterator]() { return this.values(); }
}

// ---------------------------------------------------------------------------
// Auto-stub
// ---------------------------------------------------------------------------
export function stub(name = "stub") {
  const target = function () {};
  return new Proxy(target, {
    get(t, prop) {
      if (prop === Symbol.toPrimitive) return () => "";
      if (prop === Symbol.iterator) return function* () {};
      if (prop === "then") return undefined;          // not a thenable
      if (prop === "prototype") return t.prototype;
      if (prop === "name") return name;
      if (!(prop in t)) t[prop] = stub(`${name}.${String(prop)}`);
      return t[prop];
    },
    set(t, prop, value) { t[prop] = value; return true; },
    apply() { return stub(`${name}()`); },
    construct() { return stub(`new ${name}`); },
  });
}

// Real base class so `class X extends HandlebarsApplicationMixin(ApplicationV2)` works
class ApplicationV2 {
  static DEFAULT_OPTIONS = {};
  constructor(options = {}) { this.options = options; this.document = options.document; }
  async _prepareContext() { return {}; }
  render() { return this; }
  async close(options) { await this._onClose?.(options); this.closed = true; return this; }
}
const HandlebarsApplicationMixin = (Base) => class extends Base {};

// ---------------------------------------------------------------------------
// PIXI
// ---------------------------------------------------------------------------
class DisplayObject {
  constructor() {
    this.children = [];
    this.visible = true;
    this.alpha = 1;
    this.rotation = 0;
    // Point-like fields that remember what set() was given
    const point = (x = 0, y = 0) => ({ x, y, set(a = 0, b = a) { this.x = a; this.y = b; } });
    this.position = point();
    this.scale = point(1, 1);
    this.anchor = point();
    this.pivot = point();
  }
  addChild(c) { this.children.push(c); c.parent = this; return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  removeChildren() { const c = this.children; this.children = []; return c; }
  addChildAt(c) { return this.addChild(c); }
  getLocalPosition() { return { x: 0, y: 0 }; }
  getBounds() { return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; }
  // Graphics drawing calls are recorded, not rendered
  clear() { this.calls = []; return this; }
  lineStyle(...a) { (this.calls ??= []).push(["lineStyle", ...a]); return this; }
  moveTo(...a) { (this.calls ??= []).push(["moveTo", ...a]); return this; }
  lineTo(...a) { (this.calls ??= []).push(["lineTo", ...a]); return this; }
  quadraticCurveTo(...a) { (this.calls ??= []).push(["quadraticCurveTo", ...a]); return this; }
  endFill() { return this; }
  beginFill(...a) { (this.calls ??= []).push(["beginFill", ...a]); return this; }
  drawRect(...a) { (this.calls ??= []).push(["drawRect", ...a]); return this; }
  drawCircle(...a) { (this.calls ??= []).push(["drawCircle", ...a]); return this; }
  drawPolygon(...a) { (this.calls ??= []).push(["drawPolygon", ...a]); return this; }
  destroy() { this.destroyed = true; }
  // Minimal PIXI event emitter: tests fire stage events with emit()
  on(name, fn) { ((this._listeners ??= {})[name] ??= []).push(fn); return this; }
  off(name, fn) { if (this._listeners?.[name]) this._listeners[name] = this._listeners[name].filter((f) => f !== fn && f._orig !== fn); return this; }
  once(name, fn) { const w = (...a) => { this.off(name, w); fn(...a); }; w._orig = fn; return this.on(name, w); }
  emit(name, ...args) { for (const fn of [...(this._listeners?.[name] ?? [])]) fn(...args); return this; }
}
class Text extends DisplayObject {
  constructor(text = "", style = {}) { super(); this.text = text; this.style = style; }
  get width() { return String(this.text).length * (this.style.fontSize ?? 26) * 0.6; }
}
class TextStyle {
  constructor(o = {}) { Object.assign(this, { fontSize: 26, wordWrapWidth: 100 }, o); }
  clone() { return new TextStyle({ ...this }); }
}
/**
 * Deterministic text metric: every character is 0.6 × fontSize wide, lines are
 * 1.4 × fontSize tall, wrapping happens on character count only.
 */
const TextMetrics = {
  measureText(text, style) {
    const perLine = Math.max(1, Math.floor(style.wordWrapWidth / (style.fontSize * 0.6)));
    const lines = String(text).split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
    return { height: lines * style.fontSize * 1.4, width: Math.min(String(text).length, perLine) * style.fontSize * 0.6 };
  },
};
globalThis.PIXI = new Proxy({
  DisplayObject, Container: DisplayObject, Graphics: DisplayObject, Sprite: DisplayObject,
  Text, HTMLText: Text, TextStyle, HTMLTextStyle: TextStyle, TextMetrics, CanvasTextMetrics: TextMetrics,
  Texture: { EMPTY: {}, from: () => ({ width: 100, height: 100 }) },
  Assets: { load: async (src) => ({ src, width: 100, height: 100, baseTexture: {} }) }, Rectangle: class {}, Point: class { constructor(x = 0, y = 0) { this.x = x; this.y = y; } },
  filters: stub("PIXI.filters"), BLEND_MODES: {}, utils: stub("PIXI.utils"),
}, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(`PIXI.${String(p)}`))) });

// ---------------------------------------------------------------------------
// Documents and placeables
// ---------------------------------------------------------------------------
const clone = (x) => (x === undefined ? x : structuredClone(x));
function mergeInto(target, source) {
  for (const [k, v] of Object.entries(source)) {
    if (k.startsWith("-=")) { delete target[k.slice(2)]; continue; }   // Foundry deletion key
    if (k.includes(".")) {
      const [head, ...rest] = k.split(".");
      target[head] ??= {};
      mergeInto(target[head], { [rest.join(".")]: v });
    } else if (v && typeof v === "object" && !Array.isArray(v) && target[k] && typeof target[k] === "object") {
      mergeInto(target[k], v);
    } else {
      target[k] = clone(v);
    }
  }
  return target;
}

let nextId = 1;
const DOC_FIELDS = ["_id", "x", "y", "rotation", "sort", "hidden", "locked", "shape", "flags", "name", "fillAlpha", "fillColor", "type"];

/**
 * Minimal DrawingDocument: data fields, updateSource(), and create / update / delete
 * that run Foundry's document hooks (pre-hooks can cancel by returning false).
 * Updates are also recorded in `doc.updates`, with their options in `doc.updateOptions`.
 */
export class MockDrawingDocument {
  constructor(data = {}) {
    Object.assign(this, mergeInto({
      _id: `d${nextId++}`, x: 0, y: 0, rotation: 0, sort: 0, hidden: false, locked: false,
      shape: { type: "r", width: 200, height: 200 }, flags: {},
    }, data));
    this.updates = [];
    this.updateOptions = [];
  }
  get id() { return this._id; }
  get parent() { return globalThis.canvas?.scene; }
  toObject() {
    const out = {};
    for (const k of DOC_FIELDS) if (this[k] !== undefined) out[k] = clone(this[k]);
    return out;
  }
  updateSource(changes) { mergeInto(this, changes); return changes; }
  async update(changes, options = {}) {
    if (Hooks.call("preUpdateDrawing", this, changes, options, game.user.id) === false) return undefined;
    this.updates.push(clone(changes));
    this.updateOptions.push(options);
    mergeInto(this, changes);
    await Hooks.callAll("updateDrawing", this, changes, options, game.user.id);
    return this;
  }
  async delete(options = {}) {
    if (Hooks.call("preDeleteDrawing", this, options, game.user.id) === false) return undefined;
    const placeables = globalThis.canvas.drawings.placeables;
    const i = placeables.findIndex((p) => p.document === this);
    if (i >= 0) placeables.splice(i, 1);
    await Hooks.callAll("deleteDrawing", this, options, game.user.id);
    return this;
  }
  testUserPermission() { return true; }
  get sheet() { return stub("sheet"); }
}

/** Base for CustomDrawing (foundry.canvas.placeables.Drawing). */
class Drawing extends DisplayObject {
  constructor(document) {
    super();
    this.document = document;
    this.renderFlags = { set: (f) => { this.renderFlagsSet = { ...this.renderFlagsSet, ...f }; } };
    this.refreshCount = 0;
  }
  get id() { return this.document.id; }
  get visible() { return this._visible ?? true; }
  set visible(v) { this._visible = v; }
  async draw() { return this; }
  async refresh() { this.refreshCount++; return this; }
  _refreshState() {}
  _getTargetAlpha() { return 1; }
  activateListeners() {}
  get isVisible() { return true; }

  // Selection, like PlaceableObject#control / #release
  control({ releaseOthers = true } = {}) {
    if (this._canControl && !this._canControl(game.user, {})) return false;
    if (releaseOthers) for (const p of globalThis.canvas.drawings.placeables) if (p !== this) p.release();
    this.controlled = true;
    return true;
  }
  release() { this.controlled = false; return true; }

  // Clicks and drags, modelled on Foundry's PlaceableObject: a click selects; a drag moves
  // previews ("clones") of every selected object, then one batch update on drop.
  _onClickLeft(event) { this.control({ releaseOthers: !event?.shiftKey }); }
  _onClickRight() {}
  _onClickRight2() {}
  _onDragLeftStart(event) {
    if (!this.controlled) this.control();
    const objects = globalThis.canvas.drawings.placeables.filter(p => p.controlled);
    const clones = [];
    for (const o of objects) {
      if (o._canDrag && !o._canDrag(game.user, event)) continue;
      if (o.document.locked) continue;
      clones.push({ _original: o, document: new MockDrawingDocument(o.document.toObject()), renderFlags: { set() {} } });
    }
    event.interactionData.clones = clones;
  }
  _onDragLeftMove(event) {
    const { clones, origin, destination } = event.interactionData;
    const dx = destination.x - origin.x, dy = destination.y - origin.y;
    for (const c of clones ?? []) {
      c.document.x = c._original.document.x + dx;
      c.document.y = c._original.document.y + dy;
    }
  }
  _prepareDragLeftDropUpdates(event) {
    return (event.interactionData.clones ?? []).map(c => ({ _id: c._original.id, x: c.document.x, y: c.document.y }));
  }
  _onDragLeftDrop(event) {
    const updates = this._prepareDragLeftDropUpdates(event);
    return globalThis.canvas.scene.updateEmbeddedDocuments("Drawing", updates);
  }
  _onDragLeftCancel() {}
}

// ---------------------------------------------------------------------------
// foundry, game, canvas, Hooks, ui, CONFIG
// ---------------------------------------------------------------------------
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
globalThis.foundry = new Proxy({
  utils: new Proxy({
    deepClone: clone, debounce, mergeObject: (a, b) => mergeInto(a, b), randomID: () => Math.random().toString(36).slice(2, 18),
    isNewerVersion: () => false,
    Color: { multiplyScalar: (c, f) => (Math.round(((c >> 16) & 255) * f) << 16) | (Math.round(((c >> 8) & 255) * f) << 8) | Math.round((c & 255) * f) }, getProperty: (o, k) => k.split(".").reduce((x, p) => x?.[p], o),
  }, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(`foundry.utils.${String(p)}`))) }),
  canvas: new Proxy({ placeables: new Proxy({ Drawing }, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(String(p)))) }) },
    { get: (t, p) => (p in t ? t[p] : (t[p] = stub(`foundry.canvas.${String(p)}`))) }),
  applications: new Proxy({
    api: new Proxy({ ApplicationV2, HandlebarsApplicationMixin, DialogV2: stub("DialogV2") }, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(String(p)))) }),
    sheets: new Proxy({ DrawingConfig: ApplicationV2 }, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(String(p)))) }),
  }, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(`foundry.applications.${String(p)}`))) }),
}, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(`foundry.${String(p)}`))) });

/** Hooks recorder: tests can fire any hook with Hooks.callAll(name, ...args). */
export const hookHandlers = new Map();
globalThis.Hooks = {
  on(name, fn) { if (!hookHandlers.has(name)) hookHandlers.set(name, []); hookHandlers.get(name).push(fn); return fn; },
  once(name, fn) { return this.on(name, fn); },
  off() {},
  async callAll(name, ...args) { for (const fn of hookHandlers.get(name) ?? []) await fn(...args); return true; },
  call(name, ...args) { for (const fn of hookHandlers.get(name) ?? []) if (fn(...args) === false) return false; return true; },
};

/** In-memory settings registry with Foundry's register/get/set shape. */
const settingDefs = new Map();
const settingValues = new Map();
export const settings = {
  register(ns, key, cfg) { settingDefs.set(`${ns}.${key}`, cfg); },
  registerMenu() {},
  get(ns, key) {
    const id = `${ns}.${key}`;
    if (settingValues.has(id)) return settingValues.get(id);
    // Foundry throws on a setting nobody registered: so does the mock
    if (!settingDefs.has(id)) throw new Error(`"${id}" is not a registered game setting`);
    return clone(settingDefs.get(id).default);
  },
  async set(ns, key, value) { settingValues.set(`${ns}.${key}`, value); settingDefs.get(`${ns}.${key}`)?.onChange?.(value); return value; },
  settings: settingDefs,
  /** Test helper: forget values set by a test. */
  reset() { settingValues.clear(); },
};

// Core settings the module reads
settings.register("core", "permissions", { scope: "world", default: {} });

globalThis.game = {
  settings,
  user: { id: "u1", isGM: true, role: 4, color: { css: "#28afcc" }, can: () => true },
  permissions: new Proxy({}, { get: () => [1, 2, 3, 4] }),
  keybindings: { register() {} },
  audio: { play() {} },
  users: new Collection(),
  scenes: new Collection(),
  actors: new Collection(),
  items: new Collection(),
  journal: new Collection(),
  playlists: new Collection(),
  i18n: makeI18n("en"),
  modules: { get: () => ({ api: null }) },
  socket: { on() {}, emit() {} },
  ready: true,
};

/** Canvas with a scene holding MockDrawingDocuments and placeables built from them. */
export function resetCanvas() {
  const view = document.createElement("canvas");
  document.body.appendChild(view);
  const placeables = [];
  // The scene's drawings collection always mirrors the placeables on the canvas
  const drawings = new Proxy(new Collection(), {
    get(target, prop) {
      target.clear();
      for (const p of placeables) target.set(p.document.id, p.document);
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const scene = {
    id: "s1", name: "Board", width: 3070, height: 2000, drawings, regions: new Collection(), flags: {},
    getFlag: () => undefined,
    canUserModify: () => game.user.isGM,
    /** Updates scene data and fires updateScene with the expanded changes. */
    async update(changes, options = {}) {
      const expanded = mergeInto({}, changes);
      mergeInto(this, changes);
      await Hooks.callAll("updateScene", this, expanded, options, game.user.id);
      return this;
    },
    /** One batch update; every document gets the same options object, like Foundry. */
    async updateEmbeddedDocuments(type, updates, options = {}) {
      const out = [];
      for (const { _id, ...changes } of updates) {
        const doc = placeables.find(p => p.document.id === _id)?.document;
        if (doc && await doc.update(changes, options)) out.push(doc);
      }
      return out;
    },
    /** Creates documents and their placeables (real CustomDrawing when configured). */
    async createEmbeddedDocuments(type, dataArray, options = {}) {
      const created = [];
      for (const data of dataArray) {
        const d = { ...data };
        if (!options.keepId) delete d._id;
        if (Hooks.call("preCreateDrawing", { ...d, flags: d.flags }, d, options, game.user.id) === false) continue;
        const doc = new MockDrawingDocument(d);
        const Cls = globalThis.CONFIG?.Drawing?.objectClass ?? Drawing;
        placeables.push(new Cls(doc));
        created.push(doc);
        await Hooks.callAll("createDrawing", doc, options, game.user.id);
      }
      this.created = (this.created ?? []).concat(created);
      return created;
    },
  };
  game.scenes.clear();
  game.scenes.set(scene.id, scene);
  globalThis.canvas = {
    ready: true,
    scene,
    app: { view, ticker: { fns: new Set(), add(fn) { this.fns.add(fn); }, remove(fn) { this.fns.delete(fn); } } },
    stage: Object.assign(new DisplayObject(), { pivot: { x: 0, y: 0 } }),
    primary: new DisplayObject(),
    interface: new DisplayObject(),
    drawings: Object.defineProperty(Object.assign(new DisplayObject(), {
      placeables,
      get: (id) => placeables.find((p) => p.document.id === id),
      hover: null,
    }), "controlled", { get: () => placeables.filter((p) => p.controlled) }),
    pans: [],
    animatePan(view) { this.pans.push(view); return Promise.resolve(true); },
    dimensions: { size: 100, sceneRect: { x: 0, y: 0, width: 4000, height: 3000 } },
    // 1 world unit = 1 screen px, no pan: client coordinates are world coordinates
    canvasCoordinatesFromClient: ({ x, y }) => ({ x, y }),
  };
  return globalThis.canvas;
}
resetCanvas();

globalThis.ui = new Proxy({ notifications: { info() {}, warn() {}, error() {} } }, { get: (t, p) => (p in t ? t[p] : (t[p] = stub(`ui.${String(p)}`))) });
globalThis.CONFIG = new Proxy({ Drawing: {}, TextEditor: { enrichers: [] }, Canvas: { sceneTransitions: {} } }, { get: (t, p) => (p in t ? t[p] : (t[p] = {})) });
globalThis.CONST = {
  KEYBINDING_PRECEDENCE: { PRIORITY: 0, NORMAL: 1, DEFERRED: 2 },
  DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
  USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 },
  USER_PERMISSIONS: new Proxy({}, { get: (t, p) => ({ label: String(p), defaultRole: 1 }) }),
  VIDEO_FILE_EXTENSIONS: { mp4: "video/mp4", webm: "video/webm", m4v: "video/mp4" },
};
globalThis.fromUuid = async () => null;
globalThis.fromUuidSync = () => null;
