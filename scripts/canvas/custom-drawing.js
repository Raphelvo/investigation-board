import { MODULE_ID, SOCKET_NAME, VIDEO_EXTENSIONS, DEFAULT_STAMP_TINT, FONTS } from "../config.js";
import { InvestigationBoardState } from "../state.js";
import { collaborativeUpdate, collaborativeDelete, socket, activeGlobalSounds, activeVideoBroadcasts } from "../utils/socket-handler.js";
import { truncateText, fitTextToArea, getNoteTextArea, computeNoteFontSize, resolvePinImage, getAvailablePinFiles, pickPinFileForDrawing, resolveStampImage, getAvailableStampFiles, getActiveTheme, resolveInk, openDocument } from "../utils/helpers.js";
import { NotePreviewer } from "../apps/note-previewer.js";
import { getEntry } from "../utils/case-files.js";
import { VideoPlayer } from "../apps/video-player.js";
import { isFocusDimmed, getFocus, setFocus, clearFocus, DIM_ALPHA } from "./focus.js";
import { drawAllConnectionLines, beginConnectionFrom, resetPinConnectionState, updateIncomingConnections, isBoardHidden, isInheritedHidden, isUnderVeil } from "./connection-manager.js";
import { t } from "../utils/i18n.js";
import { isLockedForMe } from "../utils/board-lock.js";
import { canBeFrame, isFrame, setFrame, startFrameDrag, endFrameDrag } from "./frames.js";
import { snapDragPreview, applySnappedPositions, clearGuides, alignTargets, arrangeNotes, ALIGN_MODES, DISTRIBUTE_MODES } from "./align.js";

// v13 namespaced imports
const Drawing = foundry.canvas.placeables.Drawing;

// A broken/missing texture path fails the same way on every _updateSprites() call
// (every refresh, every ticker frame during connection animation, etc). Log it once
// per path instead of spamming the console.
const _loggedTextureFailures = new Set();
function warnTextureLoadFailedOnce(label, path, err) {
  if (_loggedTextureFailures.has(path)) return;
  _loggedTextureFailures.add(path);
  console.error(`Investigation Board: Failed to load ${label}: ${path}`, err);
}

// The "Open" menu item only shows for the GM and for players Foundry already lets
// open the linked document (Limited or higher). Compendium index entries have no
// permission method; for those the click handler does the real check.
function canOpenLinked(uuid) {
  if (game.user.isGM) return true;
  const doc = fromUuidSync(uuid, { strict: false });
  if (!doc) return false;
  if (typeof doc.testUserPermission !== "function") return true;
  return doc.testUserPermission(game.user, "LIMITED");
}

// The document a note's "Open" item opens: its linked object, or — for a note made from
// a Case Files image/text entry, which carries no link — the entry's journal page.
// (Not actor/item/scene entries: opening those could show a name the GM withholds.)
function openableUuid(noteData) {
  const linked = noteData.linkedObject?.match(/\[([^\]]+)\]/)?.[1];
  if (linked) return linked;
  const entry = noteData.revealId ? getEntry(noteData.revealId) : null;
  return entry && (entry.kind === "image" || entry.kind === "text") ? entry.sourceUuid : null;
}

// Open a document's sheet; a journal page opens inside its journal, on that page.
async function openLinkedDocument(uuid) {
  try {
    const doc = await fromUuid(uuid);
    if (!doc) return ui.notifications.warn(t("IB.Notify.LinkedMissing"));
    if (!doc.testUserPermission(game.user, "LIMITED")) {
      return ui.notifications.warn(t("IB.Notify.NoPermission"));
    }
    openDocument(doc);
  } catch (err) {
    console.error("Investigation Board: Error opening linked document from menu", err);
  }
}

// PIXI.BlurFilter is a GPU-backed object — avoid allocating a fresh one on every
// _doUpdateSprites() call (every refresh, every ticker frame during connection
// animation). Cache one per sprite, keyed by blur radius, and reuse it.
function applyCachedBlurFilter(sprite, radius) {
  if (sprite._ibBlurFilter?._ibBlurRadius === radius) return;
  const filter = new PIXI.BlurFilter(radius);
  filter._ibBlurRadius = radius;
  sprite._ibBlurFilter = filter;
  sprite.filters = [filter];
}

export class CustomDrawing extends Drawing {
  constructor(...args) {
    super(...args);
    this.bgSprite = null;
    this.bgShadow = null;
    this.pinSprite = null;
    this.noteText = null;
    this.docTitleText = null;
    this.docBodyText = null;
    this.photoImageSprite = null;
    this.photoMask = null;
    this.stampSprite = null;
  }

  /**
   * Override _canControl to allow all users to select investigation board notes.
   * This enables collaborative selection regardless of who created the note.
   */
  _canControl(user, event) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Allow all users to control investigation board notes (not on a locked board)
      return !isLockedForMe(this.document.parent);
    }
    // Fall back to default behavior for regular drawings
    return super._canControl(user, event);
  }

  /**
   * Override _canDrag to allow all users to drag investigation board notes.
   * This enables collaborative movement regardless of who created the note.
   */
  _canDrag(user, event) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Allow all users to drag investigation board notes (unless locked, note or board)
      return !this.document.locked && !isLockedForMe(this.document.parent);
    }
    // Fall back to default behavior for regular drawings
    return super._canDrag(user, event);
  }

  /**
   * Override _canView to allow all users to view/edit investigation board notes.
   * This enables opening the edit dialog regardless of who created the note.
   */
  _canView(user, event) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Hidden notes (and pins attached only to hidden notes) are invisible to non-GM users
      if (!user.isGM && isBoardHidden(this)) return false;
      return true;
    }
    // Fall back to default behavior for regular drawings
    return super._canView?.(user, event) ?? true;
  }

  /**
   * Override canUserModify to allow all users to 'update' investigation board notes.
   * This is crucial for Foundry's MouseInteractionManager to permit right-click and other interactions.
   */
  canUserModify(user, action) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      return true;
    }
    return super.canUserModify(user, action);
  }

  /**
   * Override testUserPermission to grant all players 'UPDATE' permission for investigation notes.
   * This is the lowest-level way to ensure Foundry's interaction managers permit right-click.
   */
  testUserPermission(user, permission, {exact=false}={}) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Treat all users as having at least UPDATE permission for context menus and dragging
      const levels = foundry.CONST.DOCUMENT_OWNERSHIP_LEVELS;
      const targetLevel = typeof permission === "string" ? levels[permission] : permission;
      
      if (targetLevel <= levels.OWNER) return true;
    }
    return super.testUserPermission(user, permission, {exact});
  }

  /**
   * Override _canConfigure to allow all users to access the configuration and context menus.
   */
  _canConfigure(user, event) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      return true;
    }
    return super._canConfigure(user, event);
  }

  /**
   * Override isInteractable to skip Foundry's author-ownership check for IB notes.
   * Foundry's base getter returns false when document.author !== current user && !isGM,
   * which causes _refreshState() to set eventMode="none" every tick, blocking player drags.
   */
  get isInteractable() {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      if (this.isPreview) return false;
      if (!this.layer.active) return false;
      if (!ui.controls.tool?.interaction) return false;
      if (this.document.locked) return false;
      return true;
    }
    return super.isInteractable;
  }

  /**
   * Override _getTargetAlpha so Foundry's _refreshState() dims hidden IB notes for the GM.
   * _refreshState() calls this.alpha = this._getTargetAlpha() every render tick, so this is
   * the correct hook point — setting this.alpha manually elsewhere gets overridden each frame.
   */
  _getTargetAlpha() {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type && game.user.isGM && isBoardHidden(this)) return 0.4;
    if (noteData?.type && isFocusDimmed(this)) return DIM_ALPHA;   // focus mode
    return super._getTargetAlpha();
  }

  /**
   * A pin attached by yarn only to hidden notes is hidden from players along with them
   * (see isInheritedHidden() in connection-manager.js). Core's getter only knows the
   * pin's own `hidden` flag.
   */
  get isVisible() {
    const visible = super.isVisible;
    if (!visible || game.user.isGM || this.isPreview || this.controlled) return visible;
    if (this.document.flags?.[MODULE_ID]?.type === "pin" && isInheritedHidden(this)) return false;
    this._ibVeiled = isUnderVeil(this);    // any drawing under a revelation map's veil
    if (this._ibVeiled) return false;
    return visible;
  }

  /**
   * Override _refreshState to hide selection handles for all non-handout IB notes.
   * In v14, Drawing uses DrawingShapeControls (this.controls) for selection/resize handles.
   * _refreshFrame() was deprecated in v14 and no longer called automatically.
   */
  _refreshState() {
    super._refreshState();
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData?.type) return;

    // Handout keeps full controls — leave Foundry's defaults untouched.
    if (noteData.type === "handout") return;

    // Pin notes never show a bounding box regardless of settings.
    if (noteData.type === "pin") {
      if (this.controls) this.controls.visible = false;
      return;
    }

    if (!this.controls) return;

    const showControls = game.settings.get(MODULE_ID, "showSelectionControls");
    if (!showControls) {
      // Default behaviour: no bounding box or handles for IB notes
      this.controls.visible = false;
      return;
    }

    // Let Foundry's super manage controls.visible (hover/selected state).
    // Per-handle filtering is enforced by the patch in draw() so it survives
    // any subsequent controls._refresh() calls triggered by position/rotation changes.
    this._applyHandleVisibility();
  }

  /**
   * Hides scale and translate handles, leaving only the rotate handle visible.
   * Also hides scale handles when allowScaling is off.
   * Called from _refreshState and from the patched controls._refresh.
   */
  _applyHandleVisibility() {
    if (!this.controls?.handles) return;
    const allowScaling = game.settings.get(MODULE_ID, "allowScaling");
    for (const handle of this.controls.handles.children) {
      switch (handle.name) {
        case "rotate":
          handle.visible = true;
          handle.cursor = 'pointer';
          break;
        case "scale":
        case "scaleX":
        case "scaleY":
          handle.visible = allowScaling;
          handle.cursor = 'pointer';
          break;
        default: // "translate" and anything else
          handle.visible = false;
          break;
      }
    }
  }


  /**
   * Override activateListeners to ensure the MouseInteractionManager is configured
   * to allow right-click events even for non-owners.
   */
  activateListeners() {
    super.activateListeners();
    // Only override right-click permissions for IB notes. Applying this to
    // regular drawings changes their context-menu behavior unexpectedly.
    if (this.document.flags[MODULE_ID]?.type && this.mouseInteractionManager) {
      this.mouseInteractionManager.permissions.clickRight = () => true;
      this.mouseInteractionManager.permissions.clickRight2 = () => true;
    }
  }

  /**
   * Override double-click to open the larger preview instead of the edit sheet.
   */
  _onClickLeft2(event) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type === "pin") return;
    if (noteData?.type) {
      // Route video media notes to VideoPlayer, everything else to NotePreviewer
      if (noteData.type === "media" && noteData.videoPath) {
        new VideoPlayer(this.document).render(true);
      } else {
        new NotePreviewer(this.document).render(true);
      }
      return;
    }
    return super._onClickLeft2(event);
  }

  /**
   * Checklist notes: a click on a box ticks or unticks that line. Anything else selects
   * the note as usual.
   */
  _onClickLeft(event) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type === "checklist" && InvestigationBoardState.isActive) {
      const line = this._checklistLineAt(event);
      if (line !== null) {
        event.stopPropagation?.();
        this.toggleChecklistLine(line);
        return;
      }
    }
    return super._onClickLeft(event);
  }

  /** The text line index of the checklist box under the pointer, or null. */
  _checklistLineAt(event) {
    const rows = this._ibChecklistRows;
    if (!rows?.length) return null;
    const p = event?.getLocalPosition?.(canvas.stage)
      ?? event?.interactionData?.origin
      ?? (event?.global ? canvas.stage?.toLocal?.(event.global) ?? event.global : null);
    if (!p) return null;
    const { x, y, rotation } = this.document;
    const { width: w, height: h } = this.document.shape;
    const a = -(rotation ?? 0) * Math.PI / 180;
    const dx = p.x - (x + w / 2), dy = p.y - (y + h / 2);
    const lx = dx * Math.cos(a) - dy * Math.sin(a) + w / 2;
    const ly = dx * Math.sin(a) + dy * Math.cos(a) + h / 2;
    const row = rows.find(r => ly >= r.y0 && ly <= r.y1 && lx >= r.x0 && lx <= r.x1);
    return row ? row.line : null;
  }

  /** Tick or untick one line of a checklist (by its index in the text). */
  toggleChecklistLine(line) {
    const text = this.document.flags?.[MODULE_ID]?.text ?? "";
    const next = toggleChecklistText(text, line);
    if (next === text) return null;
    return collaborativeUpdate(this.document.id, { [`flags.${MODULE_ID}.text`]: next });
  }

  // Dragging: a frame takes the notes lying on it along; every drag snaps to neighbours.
  _onDragLeftStart(event) {
    if (this.document.flags?.[MODULE_ID]?.type) startFrameDrag(this, event);
    return super._onDragLeftStart(event);
  }

  _onDragLeftMove(event) {
    const result = super._onDragLeftMove(event);
    if (this.document.flags?.[MODULE_ID]?.type) snapDragPreview(this, event);
    return result;
  }

  _prepareDragLeftDropUpdates(event) {
    const updates = super._prepareDragLeftDropUpdates?.(event);
    return this.document.flags?.[MODULE_ID]?.type ? applySnappedPositions(updates, event) : updates;
  }

  _onDragLeftDrop(event) {
    const result = super._onDragLeftDrop(event);
    if (!this.document.flags?.[MODULE_ID]?.type) return result;
    clearGuides();
    Promise.resolve(result).finally(() => endFrameDrag(this));
    return result;
  }

  _onDragLeftCancel(event) {
    const result = super._onDragLeftCancel(event);
    if (this.document.flags?.[MODULE_ID]?.type) {
      clearGuides();
      endFrameDrag(this);
    }
    return result;
  }

  /**
   * Explicit override for single right-click.
   */
  _onClickRight(event) {
    if (!InvestigationBoardState.isActive) return super._onClickRight(event);
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData?.type) return super._onClickRight(event);

    event.stopPropagation();
    this._showContextMenu(event);
  }

  /**
   * Explicit override for double right-click.
   * This prevents Foundry from opening the default config sheet on a right double-click.
   */
  _onClickRight2(event) {
    if (!InvestigationBoardState.isActive) return super._onClickRight2(event);
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData?.type) return super._onClickRight2(event);

    event.stopPropagation();
    this._showContextMenu(event);
  }

  /**
   * Show a custom context menu at the mouse position.
   */
  async _showContextMenu(event) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData) return;
    if (isLockedForMe(this.document.parent)) return;   // locked board: players only look

    // Extract screen coordinates — handle both Foundry-wrapped events (interactionData.originalEvent)
    // and raw PIXI FederatedPointerEvents from pin sprite listeners (nativeEvent).
    const data = event.data || event.interactionData;
    const originalEvent = data?.originalEvent ?? event.nativeEvent ?? event;
    const x = originalEvent.clientX ?? 0;
    const y = originalEvent.clientY ?? 0;

    // Convert right-click screen position → note-local offset (for stamp placement)
    const worldPos = canvas.canvasCoordinatesFromClient({ x, y });
    const noteW = this.document.shape.width || 200;
    const noteH = this.document.shape.height || 200;
    const noteRot = (this.document.rotation ?? 0) * (Math.PI / 180);
    const dx = worldPos.x - (this.document.x + noteW / 2);
    const dy = worldPos.y - (this.document.y + noteH / 2);
    const cos = Math.cos(-noteRot);
    const sin = Math.sin(-noteRot);
    const clamp = (v, half) => Math.max(-half * 0.8, Math.min(half * 0.8, v));
    const stampOffsetX = clamp(dx * cos - dy * sin, noteW / 2);
    const stampOffsetY = clamp(dx * sin + dy * cos, noteH / 2);

    // Remove any existing custom context menus
    document.querySelectorAll('.ib-context-menu').forEach(el => el.remove());

    const menu = document.createElement('div');
    menu.classList.add('ib-context-menu');
    menu.style.position = 'fixed';
    menu.style.top = `${y}px`;
    menu.style.left = `${x}px`;
    menu.style.zIndex = '10000';

    if (noteData.type === "pin") {
      // Cancel any in-progress connection SYNCHRONOUSLY, before the first await below.
      // This removes the stage-level onCanvasRightClick listener before pointerup fires,
      // so the "Create connected note" menu can never appear on top of ours.
      resetPinConnectionState();

      const self = this;
      const noteId = this.document.id;

      // --- Linked object "Open" option ---
      {
        const uuid = openableUuid(noteData);
        if (uuid && canOpenLinked(uuid)) {
          const linkOption = document.createElement('div');
          linkOption.innerHTML = `<i class="fas fa-link"></i> ${t("IB.Menu.Open")}`;
          linkOption.classList.add('ib-context-menu-item');
          linkOption.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            await openLinkedDocument(uuid);
          };
          menu.appendChild(linkOption);

          const sep0 = document.createElement('div');
          sep0.classList.add('ib-context-separator');
          menu.appendChild(sep0);
        }
      }

      // ── Pin Color ────────────────────────────────────────────────────────────
      const pinColorLabel = document.createElement('div');
      pinColorLabel.classList.add('ib-context-section-label');
      pinColorLabel.innerHTML = `<i class="fas fa-thumbtack"></i> ${t("IB.Menu.PinColor")}`;
      menu.appendChild(pinColorLabel);

      const swatchRow = document.createElement('div');
      swatchRow.classList.add('ib-pin-swatches');

      const pinFiles = await getAvailablePinFiles();
      for (const filename of pinFiles) {
        const swatch = document.createElement('img');
        swatch.src = resolvePinImage(filename);
        swatch.classList.add('ib-pin-swatch');
        swatch.title = filename.replace(/\.[^.]+$/, '');
        if (noteData.pinColor === filename) swatch.classList.add('active');
        swatch.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.pinColor`]: filename });
        };
        swatchRow.appendChild(swatch);
      }

      // Auto/Random tile
      const randomSwatch = document.createElement('div');
      randomSwatch.classList.add('ib-pin-swatch', 'ib-pin-swatch-auto');
      randomSwatch.title = t("IB.Menu.AutoRandom");
      randomSwatch.innerHTML = '<i class="fas fa-shuffle"></i>';
      if (!noteData.pinColor) randomSwatch.classList.add('active');
      randomSwatch.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.pinColor`]: "" });
      };
      swatchRow.appendChild(randomSwatch);
      menu.appendChild(swatchRow);

      const sep1 = document.createElement('div');
      sep1.classList.add('ib-context-separator');
      menu.appendChild(sep1);

      // ── Connections ──────────────────────────────────────────────────────────
      const connLabel = document.createElement('div');
      connLabel.classList.add('ib-context-section-label');
      connLabel.innerHTML = `<i class="fas fa-link"></i> ${t("IB.Menu.Connections")}`;
      menu.appendChild(connLabel);

      const connections = noteData.connections || [];

      if (connections.length > 0) {
        connections.forEach((conn, i) => {
          const targetDrawing = canvas.drawings.get(conn.targetId);
          const targetFlags = targetDrawing?.document.flags[MODULE_ID];
          const rawText = (targetFlags?.text || targetFlags?.title || '')
            .replace(/<[^>]*>/g, '').trim();
          const targetLabel = rawText.slice(0, 22) || t("IB.Menu.NoteId", { id: conn.targetId.slice(0, 6) });

          const row = document.createElement('div');
          row.classList.add('ib-connection-row');

          // Color swatch — clicking opens the hidden native color picker
          const colorSwatch = document.createElement('div');
          colorSwatch.classList.add('ib-connection-color-swatch');
          colorSwatch.style.background = conn.color || '#FF0000';
          colorSwatch.title = t("IB.Menu.ChangeYarnColor");

          const colorInput = document.createElement('input');
          colorInput.type = 'color';
          colorInput.value = conn.color || '#FF0000';
          colorInput.classList.add('ib-connection-color-input');
          colorInput.onchange = async (e) => {
            e.stopPropagation();
            const updatedConns = connections.map((c, idx) =>
              idx === i ? { ...c, color: colorInput.value } : c
            );
            await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: updatedConns });
            drawAllConnectionLines();
            menu.remove();
          };
          colorSwatch.appendChild(colorInput);
          colorSwatch.onclick = (e) => { e.stopPropagation(); colorInput.click(); };

          // Target label
          const nameEl = document.createElement('span');
          nameEl.classList.add('ib-connection-name');
          nameEl.textContent = targetLabel;

          // Remove this single connection
          const removeBtn = document.createElement('button');
          removeBtn.classList.add('ib-connection-remove-btn');
          removeBtn.innerHTML = '<i class="fas fa-times"></i>';
          removeBtn.title = t("IB.Menu.RemoveThisConnection");
          removeBtn.onclick = async (e) => {
            e.stopPropagation();
            const updatedConns = connections.filter((_, idx) => idx !== i);
            await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: updatedConns });
            drawAllConnectionLines();
            menu.remove();
          };

          row.appendChild(colorSwatch);
          row.appendChild(nameEl);
          row.appendChild(removeBtn);
          menu.appendChild(row);
        });
      } else {
        const noConn = document.createElement('div');
        noConn.classList.add('ib-context-empty');
        noConn.textContent = t("IB.Menu.NoConnections");
        menu.appendChild(noConn);
      }

      // Add Connection — enters connection-creation mode from this pin
      const addConnOption = document.createElement('div');
      addConnOption.innerHTML = `<i class="fas fa-plus"></i> ${t("IB.Menu.AddConnection")}`;
      addConnOption.classList.add('ib-context-menu-item');
      addConnOption.onclick = (e) => {
        e.stopPropagation();
        menu.remove();
        beginConnectionFrom(self);
      };
      menu.appendChild(addConnOption);

      // Reset Pin — only shown when the pin was moved (Shift-drag) or resized (Alt-drag)
      if (noteData.type !== "pin" && (noteData.pinOffsetX || noteData.pinOffsetY || (noteData.pinScale ?? 1) !== 1)) {
        const resetPinOption = document.createElement('div');
        resetPinOption.innerHTML = `<i class="fas fa-rotate-left"></i> ${t("IB.Menu.ResetPin")}`;
        resetPinOption.classList.add('ib-context-menu-item');
        resetPinOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await collaborativeUpdate(noteId, {
            [`flags.${MODULE_ID}.pinOffsetX`]: 0,
            [`flags.${MODULE_ID}.pinOffsetY`]: 0,
            [`flags.${MODULE_ID}.pinScale`]: 1,
          });
        };
        menu.appendChild(resetPinOption);
      }

      // Remove All Connections (only shown when there are some)
      if (connections.length > 0) {
        const removeAllOption = document.createElement('div');
        removeAllOption.innerHTML = `<i class="fas fa-cut"></i> ${t("IB.Menu.RemoveAllConnections")}`;
        removeAllOption.classList.add('ib-context-menu-item', 'ib-context-menu-item-danger');
        removeAllOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          const confirmed = await foundry.applications.api.DialogV2.confirm({
            window: { title: t("IB.Menu.RemoveAllConnections") },
            content: `<p>${t("IB.Dialog.RemoveConnectionsPin")}</p>`,
            rejectClose: false,
            modal: true
          });
          if (!confirmed) return;
          await Promise.all([
            collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: [] }),
            updateIncomingConnections(noteId, () => null)
          ]);
          drawAllConnectionLines();
          ui.notifications.info(t("IB.Notify.ConnectionsRemoved"));
        };
        menu.appendChild(removeAllOption);
      }

      const sep2 = document.createElement('div');
      sep2.classList.add('ib-context-separator');
      menu.appendChild(sep2);

      // ── Convert To ───────────────────────────────────────────────────────────
      const convertLabel = document.createElement('div');
      convertLabel.classList.add('ib-context-section-label');
      convertLabel.innerHTML = `<i class="fas fa-exchange-alt"></i> ${t("IB.Menu.ConvertTo")}`;
      menu.appendChild(convertLabel);

      const convertTypes = [
        { id: 'sticky',   label: t("IB.Type.sticky"),  icon: 'fas fa-sticky-note' },
        { id: 'photo',    label: t("IB.Type.photo"),   icon: 'fa-solid fa-camera-polaroid' },
        { id: 'index',    label: t("IB.Type.index"),   icon: 'fa-regular fa-subtitles' },
        { id: 'handout',  label: t("IB.Type.handout"),      icon: 'fas fa-image' },
        { id: 'media',    label: t("IB.Type.media"),   icon: 'fas fa-cassette-tape' },
      ];
      convertTypes.forEach(ct => {
        const convertOption = document.createElement('div');
        convertOption.innerHTML = `<i class="${ct.icon}"></i> ${ct.label}`;
        convertOption.classList.add('ib-context-menu-item');
        convertOption.onclick = (e) => {
          e.stopPropagation();
          menu.remove();
          self._convertToNoteType(ct.id);
        };
        menu.appendChild(convertOption);
      });

      const sep3 = document.createElement('div');
      sep3.classList.add('ib-context-separator');
      menu.appendChild(sep3);

      // ── Delete ───────────────────────────────────────────────────────────────
      const deleteOption = document.createElement('div');
      deleteOption.innerHTML = `<i class="fas fa-trash"></i> ${t("IB.Common.Delete")}`;
      deleteOption.classList.add('ib-context-menu-item', 'ib-context-menu-item-danger');
      deleteOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        const confirmed = await foundry.applications.api.DialogV2.confirm({
          window: { title: t("IB.Dialog.DeletePin.Title") },
          content: `<p>${t("IB.Dialog.DeletePin.Content")}</p>`,
          rejectClose: false,
          modal: true
        });
        if (confirmed) await collaborativeDelete(noteId);
      };
      menu.appendChild(deleteOption);

      document.body.appendChild(menu);
      const closeMenu = (e) => {
        if (!menu.contains(e.target)) {
          menu.remove();
          document.removeEventListener('mousedown', closeMenu);
          window.removeEventListener('wheel', closeMenu);
        }
      };
      setTimeout(() => {
        document.addEventListener('mousedown', closeMenu);
        window.addEventListener('wheel', closeMenu);
      }, 100);
      return;
    }

    const editOption = document.createElement('div');
    editOption.innerHTML = `<i class="fas fa-edit"></i> ${t("IB.Menu.Edit")}`;
    editOption.classList.add('ib-context-menu-item');
    editOption.onclick = (e) => {
      e.stopPropagation();
      this.document.sheet.render(true);
      menu.remove();
    };

    const isVideoMedia = noteData.type === "media" && !!noteData.videoPath;
    const isAudioMedia = noteData.type === "media" && !!noteData.audioPath;

    // Audio-media-specific options (existing cassette notes)
    if (isAudioMedia) {
      const appId = `note-preview-${this.document.id}`;
      const app = foundry.applications.instances.get(appId);
      const audioEl = app?.element?.querySelector('.local-audio-player');
      const isAppPlaying = audioEl && !audioEl.paused;
      const isLegacyPlaying = Array.from(game.audio.playing.values()).some(s => s.src === noteData.audioPath);
      const isPlaying = isAppPlaying || isLegacyPlaying;

      const playMeOption = document.createElement('div');
      if (isPlaying) {
        playMeOption.innerHTML = `<i class="fas fa-stop"></i> ${t("IB.Menu.StopForMe")}`;
        playMeOption.onclick = (e) => {
          e.stopPropagation();
          if (audioEl) audioEl.pause();
          Array.from(game.audio.playing.values())
            .filter(s => s.src === noteData.audioPath)
            .forEach(s => s.stop());
          menu.remove();
        };
      } else {
        playMeOption.innerHTML = `<i class="fas fa-volume-up"></i> ${t("IB.Menu.PlayForMe")}`;
        playMeOption.onclick = (e) => {
          e.stopPropagation();
          new NotePreviewer(this.document).render(true, { autoplay: true });
          menu.remove();
        };
      }
      playMeOption.classList.add('ib-context-menu-item');
      menu.appendChild(playMeOption);

      if (game.user.isGM) {
        const isGlobalActive = activeGlobalSounds.has(noteData.audioPath) && activeGlobalSounds.get(noteData.audioPath).playing;
        const playAllOption = document.createElement('div');
        if (isGlobalActive) {
          playAllOption.innerHTML = `<i class="fas fa-stop"></i> ${t("IB.Menu.StopForAll")}`;
          playAllOption.onclick = (e) => {
            e.stopPropagation();
            if (app) {
              const globalBtn = app.element.querySelector('.global-toggle');
              if (globalBtn?.classList.contains('active')) { globalBtn.click(); menu.remove(); return; }
            }
            if (socket) {
              socket.emit(SOCKET_NAME, { action: "stopAudio", audioPath: noteData.audioPath, senderId: game.user.id });
              const sound = activeGlobalSounds.get(noteData.audioPath);
              if (sound) { sound.stop(); activeGlobalSounds.delete(noteData.audioPath); }
            }
            menu.remove();
          };
        } else {
          playAllOption.innerHTML = `<i class="fas fa-broadcast-tower"></i> ${t("IB.Menu.PlayForAll")}`;
          playAllOption.onclick = (e) => {
            e.stopPropagation();
            new NotePreviewer(this.document).render(true, { autobroadcast: true });
            menu.remove();
          };
        }
        playAllOption.classList.add('ib-context-menu-item');
        menu.appendChild(playAllOption);
      }
    }

    // Video-media-specific options
    if (isVideoMedia) {
      const videoPlayOption = document.createElement('div');
      videoPlayOption.innerHTML = `<i class="fas fa-play"></i> ${t("IB.Menu.PlayVideo")}`;
      videoPlayOption.classList.add('ib-context-menu-item');
      videoPlayOption.onclick = (e) => {
        e.stopPropagation();
        new VideoPlayer(this.document).render(true);
        menu.remove();
      };
      menu.appendChild(videoPlayOption);

      if (game.user.isGM) {
        const isBroadcasting = activeVideoBroadcasts.has(this.document.id);
        const broadcastOption = document.createElement('div');
        if (isBroadcasting) {
          broadcastOption.innerHTML = `<i class="fas fa-stop"></i> ${t("IB.Menu.StopBroadcast")}`;
          broadcastOption.onclick = (e) => {
            e.stopPropagation();
            const playerAppId = `video-player-${this.document.id}`;
            const playerApp = foundry.applications.instances.get(playerAppId);
            if (playerApp) playerApp._stopBroadcast();
            else if (socket) socket.emit(SOCKET_NAME, { action: "stopVideoBroadcast", drawingId: this.document.id, senderId: game.user.id });
            menu.remove();
          };
        } else {
          broadcastOption.innerHTML = `<i class="fas fa-broadcast-tower"></i> ${t("IB.Menu.OpenForAll")}`;
          broadcastOption.onclick = (e) => {
            e.stopPropagation();
            const playerApp = new VideoPlayer(this.document);
            playerApp.render(true);
            setTimeout(() => playerApp._startBroadcast(), 300);
            menu.remove();
          };
        }
        broadcastOption.classList.add('ib-context-menu-item');
        menu.appendChild(broadcastOption);
      }
    }

    const viewOption = document.createElement('div');
    viewOption.innerHTML = `<i class="fas fa-magnifying-glass"></i> ${t("IB.Menu.View")}`;
    viewOption.classList.add('ib-context-menu-item');
    viewOption.onclick = (e) => {
      e.stopPropagation();
      if (isVideoMedia) {
        new VideoPlayer(this.document).render(true);
      } else {
        new NotePreviewer(this.document).render(true);
      }
      menu.remove();
    };

    const removeConnectionsOption = document.createElement('div');
    removeConnectionsOption.innerHTML = `<i class="fas fa-cut"></i> ${t("IB.Menu.RemoveConnections")}`;
    removeConnectionsOption.classList.add('ib-context-menu-item');
    removeConnectionsOption.onclick = async (e) => {
      e.stopPropagation();
      menu.remove();

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: t("IB.Menu.RemoveAllConnections") },
        content: `<p>${t("IB.Dialog.RemoveConnectionsNote")}</p>`,
        rejectClose: false,
        modal: true
      });

      if (confirm) {
        const noteId = this.document.id;

        await Promise.all([
          // Clear outgoing connections (from this note to others)
          collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: [] }),
          // Clear incoming connections (from other notes to this one)
          updateIncomingConnections(noteId, () => null)
        ]);

        drawAllConnectionLines();
        ui.notifications.info(t("IB.Notify.ConnectionsRemoved"));
      }
    };

    menu.appendChild(editOption);
    menu.appendChild(viewOption);

    // Focus mode (this client only)
    const focused = getFocus()?.id === this.document.id;
    const focusOption = document.createElement('div');
    focusOption.innerHTML = focused ? `<i class="fas fa-expand"></i> ${t("IB.Menu.ExitFocus")}` : `<i class="fas fa-bullseye"></i> ${t("IB.Menu.Focus")}`;
    focusOption.classList.add('ib-context-menu-item');
    focusOption.onclick = (e) => {
      e.stopPropagation();
      if (focused) clearFocus(); else setFocus(this.document.id);
      menu.remove();
    };
    menu.appendChild(focusOption);

    // Stacking order: a big coloured note sent to the back works as a zone
    const sorts = canvas.drawings.placeables
      .filter(d => d.document.flags?.[MODULE_ID]?.type && d !== this)
      .map(d => d.document.sort ?? 0);
    for (const [label, icon, toBack] of [[t("IB.Menu.SendToBack"), "fa-arrow-down", true], [t("IB.Menu.BringToFront"), "fa-arrow-up", false]]) {
      const opt = document.createElement('div');
      opt.innerHTML = `<i class="fas ${icon}"></i> ${label}`;
      opt.classList.add('ib-context-menu-item');
      opt.onclick = (e) => {
        e.stopPropagation();
        const sort = sorts.length ? (toBack ? Math.min(...sorts) - 1 : Math.max(...sorts) + 1) : 0;
        collaborativeUpdate(this.document.id, { sort });
        menu.remove();
      };
      menu.appendChild(opt);
    }

    // Frame: carries the notes lying on it when it moves
    if (canBeFrame(this.document)) {
      const on = isFrame(this.document);
      const frameToggle = document.createElement('div');
      frameToggle.innerHTML = `<i class="fas ${on ? "fa-square-check" : "fa-vector-square"}"></i> ${t(on ? "IB.Menu.FrameOff" : "IB.Menu.FrameOn")}`;
      frameToggle.classList.add('ib-context-menu-item', 'ib-frame-toggle');
      frameToggle.onclick = (e) => {
        e.stopPropagation();
        menu.remove();
        setFrame(this.document, !on);
      };
      menu.appendChild(frameToggle);
    }

    // Align / Distribute: two selected notes or more, this one among them
    const alignSet = alignTargets(this);
    if (alignSet.length) {
      const alignItem = document.createElement('div');
      alignItem.classList.add('ib-context-menu-item', 'ib-has-submenu', 'ib-align-menu');
      alignItem.innerHTML = `<i class="fas fa-align-center"></i><span style="flex:1">${t("IB.Menu.Align", { n: alignSet.length })}</span><i class="fas fa-caret-right"></i>`;
      const sub = document.createElement('div');
      sub.classList.add('ib-submenu');
      const ICONS = {
        left: "fa-align-left", hcenter: "fa-align-center", right: "fa-align-right",
        top: "fa-arrow-up-long", vmiddle: "fa-grip-lines", bottom: "fa-arrow-down-long",
        hspace: "fa-arrows-left-right", vspace: "fa-arrows-up-down",
      };
      const modes = alignSet.length >= 3 ? [...ALIGN_MODES, null, ...DISTRIBUTE_MODES] : ALIGN_MODES;
      for (const mode of modes) {
        if (!mode) {
          const sep = document.createElement('div');
          sep.classList.add('ib-context-separator');
          sub.appendChild(sep);
          continue;
        }
        const item = document.createElement('div');
        item.classList.add('ib-context-menu-item');
        item.dataset.mode = mode;
        item.innerHTML = `<i class="fas ${ICONS[mode]}"></i> ${t(`IB.Align.${mode}`)}`;
        item.onclick = (e) => {
          e.stopPropagation();
          menu.remove();
          arrangeNotes(alignSet, mode);
        };
        sub.appendChild(item);
      }
      alignItem.appendChild(sub);
      menu.appendChild(alignItem);
    }

    if (game.user.isGM) {
      const isHidden = this.document.hidden;
      const toggleVisOption = document.createElement('div');
      toggleVisOption.innerHTML = isHidden
        ? `<i class="fas fa-eye"></i> ${t("IB.Menu.RevealToPlayers")}`
        : `<i class="fas fa-eye-slash"></i> ${t("IB.Menu.HideFromPlayers")}`;
      toggleVisOption.classList.add('ib-context-menu-item');
      toggleVisOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        await this.document.update({ hidden: !isHidden });
      };
      menu.appendChild(toggleVisOption);
    }

    // Linked Object Option
    {
      const uuid = openableUuid(noteData);
      if (uuid && canOpenLinked(uuid)) {
        const linkOption = document.createElement('div');
        linkOption.innerHTML = `<i class="fas fa-link"></i> ${t("IB.Menu.Open")}`;
        linkOption.classList.add('ib-context-menu-item');
        linkOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await openLinkedDocument(uuid);
        };
        menu.appendChild(linkOption);
      }
    }

    const deleteOption = document.createElement('div');
    deleteOption.innerHTML = `<i class="fas fa-trash"></i> ${t("IB.Common.Delete")}`;
    deleteOption.classList.add('ib-context-menu-item');
    deleteOption.onclick = async (e) => {
      e.stopPropagation();
      menu.remove();

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: t("IB.Dialog.DeleteNote.Title") },
        content: `<p>${t("IB.Dialog.DeleteNote.Content")}</p>`,
        rejectClose: false,
        modal: true
      });

      if (confirm) {
        await collaborativeDelete(this.document.id);
      }
    };

    // Photo ↔ handout: same picture, other frame. In place, so connections, link,
    // stamp and Case Files tracking all stay with the note.
    if (noteData.type === "photo" || noteData.type === "handout") {
      const toHandout = noteData.type === "photo";
      const frameOption = document.createElement('div');
      frameOption.innerHTML = toHandout
        ? `<i class="fas fa-image"></i> ${t("IB.Menu.ShowAsHandout")}`
        : `<i class="fa-solid fa-camera-polaroid"></i> ${t("IB.Menu.ShowAsPhoto")}`;
      frameOption.classList.add('ib-context-menu-item');
      frameOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        const { swapNoteFrame } = await import("../utils/creation-utils.js");
        await swapNoteFrame(this.document);
      };
      menu.appendChild(frameOption);
    }

    const STAMPABLE_TYPES = ["photo", "document", "index", "handout", "sticky", "media", "timeline", "checklist"];
    if (STAMPABLE_TYPES.includes(noteData.type)) {
      const stampItem = document.createElement('div');
      stampItem.classList.add('ib-context-menu-item', 'ib-has-submenu');
      stampItem.innerHTML = `<i class="fas fa-stamp"></i><span style="flex:1">${t("IB.Menu.Stamp")}</span><i class="fas fa-caret-right"></i>`;

      const submenu = document.createElement('div');
      submenu.classList.add('ib-submenu');
      stampItem.appendChild(submenu);

      // Populate stamp options asynchronously — fast enough before hover fires
      getAvailableStampFiles().then(files => {
        files.forEach(filename => {
          const label = filename.replace(/\.(webp|png)$/i, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
          const item = document.createElement('div');
          item.classList.add('ib-context-menu-item');
          item.innerHTML = `<i class="fas fa-stamp"></i> ${label}`;
          if (noteData.stamp?.key === filename) item.classList.add('ib-active');
          item.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            const rotation = (Math.random() * 40) - 20;
            await collaborativeUpdate(this.document.id, {
              [`flags.${MODULE_ID}.stamp`]: { key: filename, rotation, offsetX: stampOffsetX, offsetY: stampOffsetY }
            });
          };
          submenu.appendChild(item);
        });

        const sep = document.createElement('div');
        sep.classList.add('ib-context-separator');
        submenu.appendChild(sep);

        const removeStampItem = document.createElement('div');
        removeStampItem.classList.add('ib-context-menu-item');
        removeStampItem.innerHTML = `<i class="fas fa-times"></i> ${t("IB.Menu.RemoveStamp")}`;
        removeStampItem.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await collaborativeUpdate(this.document.id, {
            [`flags.${MODULE_ID}.stamp`]: null
          });
        };
        submenu.appendChild(removeStampItem);
      });

      menu.appendChild(stampItem);
    }

    menu.appendChild(removeConnectionsOption);
    menu.appendChild(deleteOption);
    document.body.appendChild(menu);

    // Close menu when clicking elsewhere or scrolling
    const closeMenu = (e) => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('mousedown', closeMenu);
        window.removeEventListener('wheel', closeMenu);
      }
    };
    
    // Delay adding the listener to avoid immediate closing if the right-click event bubbles
    setTimeout(() => {
      document.addEventListener('mousedown', closeMenu);
      window.addEventListener('wheel', closeMenu);
    }, 100);
  }

  // Ensure sprites are created when the drawing is first rendered.
  async draw() {
    await super.draw();
    // Only apply IB-specific rendering to IB notes. Regular drawings must not
    // have their rendering overridden by this module.
    if (!this.document.flags[MODULE_ID]?.type) return this;

    this.element?.setAttribute("data-investigation-note", "true");

    // Patch this.controls._refresh (created fresh each draw() by Foundry) so that
    // our per-handle visibility is reapplied after every Foundry controls refresh.
    // This prevents position/rotation updates from resetting handle visibility.
    const noteType = this.document.flags[MODULE_ID]?.type;
    if (this.controls && noteType && noteType !== "handout" && noteType !== "pin") {
      const originalRefresh = this.controls._refresh.bind(this.controls);
      const self = this;
      this.controls._refresh = function() {
        originalRefresh();
        if (game.settings.get(MODULE_ID, "showSelectionControls")) {
          self._applyHandleVisibility();
        }
      };
    }

    await this._updateSprites();
    import("./connection-manager.js").then(m => m.requestGlobalRedraw());
    return this;
  }

  // Ensure sprites update correctly on refresh.
  async refresh() {
    await super.refresh();
    // Only apply IB-specific rendering to IB notes.
    if (!this.document.flags[MODULE_ID]?.type) return this;

    this.element?.setAttribute("data-investigation-note", "true");
    await this._updateSprites();
    import("./connection-manager.js").then(m => m.requestGlobalRedraw());
    return this;
  }

  async _updateSprites() {
    // Guard against concurrent execution. If a call is already in progress, queue one
    // re-run for when it finishes so the latest data is always applied.
    if (this._spriteUpdateRunning) {
      this._spriteUpdateQueued = true;
      return;
    }
    this._spriteUpdateRunning = true;
    try {
      await this._doUpdateSprites();
    } finally {
      this._spriteUpdateRunning = false;
      if (this._spriteUpdateQueued) {
        this._spriteUpdateQueued = false;
        this._updateSprites();
      }
    }
  }

  /**
   * Load (or destroy) the pin sprite for this note.
   *
   * The global "pinColor" setting controls visibility:
   *   "none"   → destroy any existing sprite and bail out.
   *   "random" → deterministically pick an image from the pin folder based
   *              on the drawing ID (same result on every client); the GM
   *              client persists the choice to the note's flags so it stays
   *              stable even if the folder contents later change.
   *
   * The per-note flag `noteData.pinColor` stores the bare filename
   * (e.g. "redPin.webp").  resolvePinImage() prepends the configured
   * folder at render time, so switching the folder setting instantly
   * re-resolves every note without touching flag data.
   *
   * @param {object} noteData  The investigation-board flags for this drawing.
   */
  async _loadPinTexture(noteData) {
    const pinSetting = game.settings.get(MODULE_ID, "pinColor");

    // Global "none" OR per-note "none" — destroy sprite for this note
    if (pinSetting === "none" || noteData.pinColor === "none") {
      if (this.pinSprite) {
        if (this.pinSprite.parent) this.pinSprite.parent.removeChild(this.pinSprite);
        this.pinSprite.destroy();
        this.pinSprite = null;
      }
      return;
    }

    if (!this.pinSprite || this.pinSprite.destroyed) {
      if (this.pinSprite) this.pinSprite.destroy();
      this.pinSprite = new PIXI.Sprite();
    }

    let pinFilename = noteData.pinColor;
    if (!pinFilename) {
      // Deterministic "random": hash the drawing ID into the sorted file list
      // so every client resolves the same pin without waiting on a flag write.
      const files = await getAvailablePinFiles();
      pinFilename = pickPinFileForDrawing(this.document.id, files);
      if (!pinFilename) return;
      // Persist from the GM client only — avoids N clients racing to write
      // different values through the socket on first render.
      if (game.user.isGM) {
        await collaborativeUpdate(this.document.id, { [`flags.${MODULE_ID}.pinColor`]: pinFilename });
      }
    }

    const pinImage = resolvePinImage(pinFilename);
    try {
      const texture = await PIXI.Assets.load(pinImage);
      if (texture && this.pinSprite && !this.pinSprite.destroyed) {
        this.pinSprite.texture = texture;
      }
    } catch (err) {
      warnTextureLoadFailedOnce("pin texture", pinImage, err);
    }
  }

  async _loadStampTexture(noteData) {
    const STAMPABLE_TYPES = ["photo", "document", "index", "handout", "sticky", "media", "timeline", "checklist"];
    const stamp = noteData.stamp;

    if (!STAMPABLE_TYPES.includes(noteData.type) || !stamp?.key) {
      if (this.stampSprite && !this.stampSprite.destroyed) {
        if (this.stampSprite.parent) this.stampSprite.parent.removeChild(this.stampSprite);
        this.stampSprite.destroy();
        this.stampSprite = null;
      }
      return;
    }

    if (!this.stampSprite || this.stampSprite.destroyed) {
      if (this.stampSprite) this.stampSprite.destroy();
      this.stampSprite = new PIXI.Sprite();
      this.stampSprite.anchor.set(0.5);
    }

    const w = this.document.shape.width || 200;
    const h = this.document.shape.height || 200;
    const rot = ((stamp.rotation ?? 0) * Math.PI) / 180;

    // Only reload texture when the stamp image actually changed
    if (this.stampSprite._ibStampKey !== stamp.key) {
      const stampPath = resolveStampImage(stamp.key);
      try {
        const texture = await PIXI.Assets.load(stampPath);
        if (!texture || !this.stampSprite || this.stampSprite.destroyed) return;
        this.stampSprite.texture = texture;
        this.stampSprite._ibStampKey = stamp.key;
      } catch (err) {
        warnTextureLoadFailedOnce("stamp", stampPath, err);
        return;
      }
    }

    if (!this.stampSprite || this.stampSprite.destroyed) return;

    const STAMP_SIZES = { 'x-mark.webp': 0.70 };
    const stampRatio = this.stampSprite.texture.width / this.stampSprite.texture.height;
    const maxSize = Math.min(w, h) * (STAMP_SIZES[stamp.key] ?? 0.35);
    if (maxSize / stampRatio <= maxSize) {
      this.stampSprite.width = maxSize;
      this.stampSprite.height = maxSize / stampRatio;
    } else {
      this.stampSprite.height = maxSize;
      this.stampSprite.width = maxSize * stampRatio;
    }

    this.stampSprite.rotation = rot;
    this.stampSprite.alpha = 0.85;
    try {
      this.stampSprite.tint = game.settings.get(MODULE_ID, "stampTint") || DEFAULT_STAMP_TINT;
    } catch(e) { this.stampSprite.tint = 0x990000; }

    // Clamp center using the actual rotated bounding box so the stamp never
    // escapes the note edges regardless of tilt or aspect ratio.
    const halfSprW = this.stampSprite.width / 2;
    const halfSprH = this.stampSprite.height / 2;
    const aabbHalfW = halfSprW * Math.abs(Math.cos(rot)) + halfSprH * Math.abs(Math.sin(rot));
    const aabbHalfH = halfSprW * Math.abs(Math.sin(rot)) + halfSprH * Math.abs(Math.cos(rot));
    const cx = Math.max(-w / 2 + aabbHalfW, Math.min(w / 2 - aabbHalfW, stamp.offsetX ?? 0));
    const cy = Math.max(-h / 2 + aabbHalfH, Math.min(h / 2 - aabbHalfH, stamp.offsetY ?? 0));
    this.stampSprite.position.set(w / 2 + cx, h / 2 + cy);

    // Re-add only if not already the topmost child — avoids render tree churn on every refresh
    if (this.shape.children.at(-1) !== this.stampSprite) {
      if (this.stampSprite.parent) this.stampSprite.parent.removeChild(this.stampSprite);
      this.shape.addChild(this.stampSprite);
    }
  }

  async _doUpdateSprites() {
    if (!this.shape) return;
    const noteData = this.document.flags[MODULE_ID];
    if (!noteData) return;

    // A note whose type changed in place (the photo ↔ handout frame swap) rebuilds its
    // sprites from scratch: each layout reuses whatever sprites it finds, so leftovers
    // would keep the old layout's shadow and stacking (a polaroid drawn over its photo).
    if (this._ibLayoutType && this._ibLayoutType !== noteData.type) {
      for (const key of ["bgShadow", "bgSprite", "photoImageSprite", "photoMask", "noteText", "stampSprite", "timelineGfx", "checklistGfx"]) {
        const sprite = this[key];
        if (!sprite) continue;
        sprite.parent?.removeChild(sprite);
        if (!sprite.destroyed) sprite.destroy();
        this[key] = null;
      }
    }
    this._ibLayoutType = noteData.type;

    // Destroy document-only sprites when the note is no longer a document note
    if (noteData.type !== "document") {
      if (this.docTitleText && !this.docTitleText.destroyed) {
        this.shape.removeChild(this.docTitleText);
        this.docTitleText.destroy();
        this.docTitleText = null;
      }
      if (this.docBodyText && !this.docBodyText.destroyed) {
        this.shape.removeChild(this.docBodyText);
        this.docBodyText.destroy();
        this.docBodyText = null;
      }
    }

    if (noteData.type === "timeline") {
      await this._drawTimeline(noteData);
      return;
    }

    if (noteData.type === "checklist") {
      await this._drawChecklist(noteData);
      return;
    }

    const isPhoto = noteData.type === "photo";
    const isIndex = noteData.type === "index";
    const isHandout = noteData.type === "handout";
    const isMedia = noteData.type === "media";

    // MEDIA NOTE LAYOUT (Cassette tape or VHS tape)
    if (isMedia) {
      const isVideo = isVideoMedia(noteData);
      // isVideoDisplay uses the mediaMode flag so layout/text position is correct even
      // when a video-mode note has no videoPath set yet (isVideo would be false then).
      const isVideoDisplay = (noteData.mediaMode ?? (noteData.videoPath ? 'video' : 'audio')) === 'video';
      const drawingWidth = this.document.shape.width || 400;
      // Audio cassette ratio: 0.74 (470×350) — VHS tape ratio: 0.571 (875×500)
      const drawingHeight = this.document.shape.height || Math.round(drawingWidth * (isVideo ? 0.571 : 0.74));

      // No background sprite for media (we use photoImageSprite for the cassette)
      if (this.bgSprite) {
        this.shape.removeChild(this.bgSprite);
        this.bgSprite.destroy();
        this.bgSprite = null;
      }

      if (!this.photoImageSprite || !this.photoImageSprite.parent) {
        if (this.photoImageSprite) this.photoImageSprite.destroy();
        this.photoImageSprite = new PIXI.Sprite();
        this.shape.addChild(this.photoImageSprite);
      }

      // --- Cassette Shadow ---
      if (!this.bgShadow) {
        this.bgShadow = new PIXI.Sprite();
        this.shape.addChildAt(this.bgShadow, 0); // Put it behind everything
      }

      const fallbackImage = isVideo ? "modules/investigation-board/assets/video1.webp"
                                     : "modules/investigation-board/assets/cassette1.webp";
      const imagePath = noteData.image || fallbackImage;
      try {
        const texture = await PIXI.Assets.load(imagePath);
        if (texture) {
          // Update shadow
          if (this.bgShadow) {
            this.bgShadow.texture = texture;
            this.bgShadow.width = drawingWidth;
            this.bgShadow.height = drawingHeight;
            try { this.bgShadow.tint = 0x000000; } catch(e) {}
            this.bgShadow.alpha = 0.4;
            this.bgShadow.position.set(6, 6); // Offset shadow
            applyCachedBlurFilter(this.bgShadow, 2);
          }

          if (this.photoImageSprite && this.photoImageSprite.parent) {
            this.photoImageSprite.texture = texture;
            this.photoImageSprite.width = drawingWidth;
            this.photoImageSprite.height = drawingHeight;
            this.photoImageSprite.position.set(0, 0);
            
            this.photoImageSprite.mask = null;
            if (this.photoMask) this.photoMask.visible = false;
            this.photoImageSprite.visible = true;
            this.photoImageSprite.alpha = 1;
          }
        }
      } catch (err) {
        warnTextureLoadFailedOnce("media image", imagePath, err);
      }

      // --- Pin Sprite (managed by updatePins, just load texture here) ---
      await this._loadPinTexture(noteData);

      // Show handwritten label text on cassette (audio) or VHS tape (video) notes.
      // Position differs between the two: cassette label is below the reel window;
      // VHS label spans the upper front face.
      const labelText = noteData.text || "";
      if (labelText) {
        const font = noteData.font || game.settings.get(MODULE_ID, "font");
        const defaultFontSize = isVideoDisplay ? 25 : 18;
        const baseFontSize = noteData.fontSize ?? defaultFontSize;
        const fontBoost = font === "Caveat" ? 1.6 : 1.0;
        const fontSize = (drawingWidth / 400) * baseFontSize * fontBoost;

        // Label geometry: VHS label is wider and sits higher than a cassette label
        const wrapWidth = isVideoDisplay ? drawingWidth * 0.65 : drawingWidth * 0.50;
        const textX    = drawingWidth / 2;
        const textY    = isVideoDisplay ? drawingHeight * 0.5 : drawingHeight * 0.30;

        const textStyle = new PIXI.TextStyle({
          fontFamily: font,
          fontSize,
          fill: resolveInk(noteData.textColor),
          wordWrap: true,
          wordWrapWidth: wrapWidth,
          align: "center",
        });

        if (!this.noteText || this.noteText.destroyed) {
          this.noteText = new PIXI.Text(labelText, textStyle);
          this.noteText.anchor.set(0.5);
          this.shape.addChild(this.noteText);
        } else {
          this.noteText.style = textStyle;
          this.noteText.text = labelText;
        }
        this.noteText.position.set(textX, textY);
        this.noteText.visible = true;
      } else {
        if (this.noteText) this.noteText.visible = false;
      }

      await this._loadStampTexture(noteData);
      return; // Early exit for media notes
    }

    // DOCUMENT NOTE LAYOUT (A4-style parchment/paper with title + body text)
    if (noteData.type === "document") {
      const docW = this.document.shape.width || 595;
      const docH = this.document.shape.height || 842;
      const MARGIN = Math.round(docW * 0.105);

      // Destroy photo sprite if present from a previous type
      if (this.photoImageSprite) {
        if (this.photoImageSprite.parent) this.shape.removeChild(this.photoImageSprite);
        this.photoImageSprite.destroy();
        this.photoImageSprite = null;
      }
      if (this.photoMask) this.photoMask.visible = false;

      // Background + shadow
      const docBackgrounds = getActiveTheme().docBackgrounds;
      const bgKey = noteData.docBackground || "parchment";
      const bgImage = (docBackgrounds[bgKey] || docBackgrounds.parchment).path;

      if (!this.bgSprite) {
        this.bgSprite = new PIXI.Sprite();
        this.shape.addChild(this.bgSprite);
      }
      if (!this.bgShadow) {
        this.bgShadow = new PIXI.Sprite();
        this.shape.addChildAt(this.bgShadow, 0);
      }

      try {
        const texture = await PIXI.Assets.load(bgImage);
        if (texture) {
          if (this.bgShadow && !this.bgShadow.destroyed) {
            this.bgShadow.texture = texture;
            this.bgShadow.width = docW;
            this.bgShadow.height = docH;
            try { this.bgShadow.tint = 0x000000; } catch(e) {}
            this.bgShadow.alpha = 0.35;
            this.bgShadow.position.set(8, 8);
            applyCachedBlurFilter(this.bgShadow, 4);
          }
          if (this.bgSprite && !this.bgSprite.destroyed) {
            this.bgSprite.texture = texture;
            this.bgSprite.width = docW;
            this.bgSprite.height = docH;
            this.bgSprite.tint = 0xFFFFFF;
          }
        }
      } catch(err) {
        warnTextureLoadFailedOnce("document background", bgImage, err);
      }

      // Pin sprite
      await this._loadPinTexture(noteData);

      // Text setup
      const font = noteData.font || game.settings.get(MODULE_ID, "font");
      const textColor = resolveInk(noteData.textColor);
      const titleFontSize = Math.round((docW / 595) * 28);
      const bodyFontSize = Math.round((docW / 595) * Math.max(8, noteData.fontSize || 14));
      const titleAreaHeight = titleFontSize * 3; // space reserved for the title zone

      // Title
      const titleStr = noteData.title || "";
      const titleStyle = new PIXI.TextStyle({
        fontFamily: font,
        fontSize: titleFontSize,
        fill: textColor,
        wordWrap: true,
        wordWrapWidth: docW - MARGIN * 2,
        align: "center",
      });
      if (!this.docTitleText || this.docTitleText.destroyed) {
        this.docTitleText = new PIXI.Text(titleStr, titleStyle);
        this.docTitleText.anchor.set(0.5, 0);
        this.shape.addChild(this.docTitleText);
      } else {
        this.docTitleText.style = titleStyle;
        this.docTitleText.text = titleStr;
      }
      this.docTitleText.anchor.set(0.5, 0);
      this.docTitleText.visible = !!titleStr;
      this.docTitleText.position.set(docW / 2, MARGIN);

      // Body (HTMLText so bold/italic/alignment from journal pages are preserved)
      const bodyStr = noteData.text || "";
      // HTMLTextStyle (not TextStyle) sets the SVG foreignObject width so <p> blocks wrap.
      // tagStyles locks the selected font on every inline tag — without this, <b> falls
      // back to the browser default bold font instead of inheriting the note's font.
      const HTMLTextStyle = PIXI.HTMLTextStyle ?? PIXI.TextStyle;
      const tagFont = { fontFamily: font };
      const bodyStyle = new HTMLTextStyle({
        fontFamily: font,
        fontSize: bodyFontSize,
        fill: textColor,
        wordWrap: true,
        wordWrapWidth: docW - MARGIN * 2,
        align: "left",
        tagStyles: {
          b:      { ...tagFont, fontWeight: 'bold' },
          strong: { ...tagFont, fontWeight: 'bold' },
          i:      { ...tagFont, fontStyle: 'italic' },
          em:     { ...tagFont, fontStyle: 'italic' },
          u:      tagFont,
          s:      tagFont,
          strike: tagFont,
          span:   tagFont,
          p:      tagFont,
        },
      });
      // Embed the actual font file into the SVG this style will generate. Without
      // this, the rasterized SVG has no @font-face of its own — it renders in total
      // isolation from the page (confirmed: opening the data-URI directly in a new
      // tab shows the same broken result as on the note) and silently falls back to
      // a generic font, which needs a different amount of vertical space than what
      // was measured using the real font a moment earlier — the mismatch gets clipped
      // with no error. loadFont() caches by URL internally, so this is cheap after
      // the first call for a given font. Non-custom (system/web-safe) fonts don't
      // need this — the browser already has them regardless of embedding.
      const fontDef = FONTS.find(f => f.name === font);
      if (fontDef?.file) {
        await bodyStyle.loadFont(`modules/${MODULE_ID}/assets/fonts/${fontDef.file}`);
      }
      if (!this.docBodyText || this.docBodyText.destroyed) {
        this.docBodyText = new PIXI.HTMLText(bodyStr, bodyStyle);
        this.docBodyText.anchor.set(0, 0);
        this.shape.addChild(this.docBodyText);
        // @pixi/text-html's internal SVG root (`_svgRoot`) is never given an explicit
        // width/height before its very first measurement pass — only the foreignObject
        // inside it gets one (hardcoded 10000x10000 at construction). An un-sized <svg>
        // gets the browser's default intrinsic viewport (300x150 CSS px), which clips
        // the foreignObject's content on that first pass regardless of its own declared
        // size, especially at higher devicePixelRatio (150 * resolution can be well
        // under a real multi-paragraph body's rendered height). Pre-size it directly so
        // the first-ever measurement isn't relying on that browser default. This reaches
        // into a private (underscore) field because there's no public API for it —
        // fragile against a library version bump, but there's no other hook available.
        if (this.docBodyText._svgRoot) {
          this.docBodyText._svgRoot.setAttribute('width', '4000');
          this.docBodyText._svgRoot.setAttribute('height', '8000');
        }
      } else {
        this.docBodyText.style = bodyStyle;
        this.docBodyText.text = bodyStr;
      }
      // PIXI.HTMLText hard-clamps its rendered texture to maxWidth/maxHeight
      // (default 2024px each, in resolution-scaled texture pixels) and silently drops
      // content beyond that — no error, just a console warning. A 14pt multi-paragraph
      // body easily exceeds 2024px of actual texture height on a high-DPI display
      // (resolution > ~2.4x), long before it exceeds the note's logical 842-unit height.
      this.docBodyText.maxWidth = 8000;
      this.docBodyText.maxHeight = 8000;
      this.docBodyText.anchor.set(0, 0);
      this.docBodyText.visible = true;
      this.docBodyText.position.set(MARGIN, MARGIN + (titleStr ? titleAreaHeight + 20 : 0));

      // PIXI.HTMLText's texture regeneration is async (rasterizes via a data-URI
      // <img>) and its own _render() loop fires it without awaiting it — a stale-
      // update guard means a later updateText() call can abandon an in-flight one,
      // so on a batch creation (multiple document notes at once) which frame's
      // image load actually "wins" is a race, producing inconsistent partial
      // content across runs. Force it to complete here, synchronously from this
      // async function's perspective, so the sprite is fully correct before this
      // method returns instead of depending on the render loop settling right.
      await this.docBodyText.updateText(false);

      await this._loadStampTexture(noteData);
      return; // Early exit for document notes
    }

    // PIN ONLY LAYOUT
    if (noteData.type === "pin") {
      // No background for pin-only
      if (this.bgSprite) {
        this.shape.removeChild(this.bgSprite);
        this.bgSprite.destroy();
        this.bgSprite = null;
      }
      if (this.bgShadow) {
        this.shape.removeChild(this.bgShadow);
        this.bgShadow.destroy();
        this.bgShadow = null;
      }
      if (this.photoImageSprite) {
        this.shape.removeChild(this.photoImageSprite);
        this.photoImageSprite.destroy();
        this.photoImageSprite = null;
      }

      // --- Pin Sprite (managed by updatePins, just load texture here) ---
      await this._loadPinTexture(noteData);

      // Hide text
      if (this.noteText) this.noteText.visible = false;

      await this._loadStampTexture(noteData);
      return;
    }

    // HANDOUT NOTE LAYOUT (Image-only, transparent background)
    if (isHandout) {
      const drawingWidth = this.document.shape.width || 400;
      const drawingHeight = this.document.shape.height || 400;

      // No background sprite for handouts (transparent)
      if (this.bgSprite) {
        this.shape.removeChild(this.bgSprite);
        this.bgSprite.destroy();
        this.bgSprite = null;
      }

      // --- User Image (primary content) ---
      // Check if sprite exists and has a valid parent, recreate if orphaned
      if (!this.photoImageSprite || !this.photoImageSprite.parent) {
        // Destroy old sprite if it exists
        if (this.photoImageSprite) {
          try { this.photoImageSprite.destroy(); } catch(e) {}
          this.photoImageSprite = null;
        }
        this.photoImageSprite = new PIXI.Sprite();
        this.shape.addChild(this.photoImageSprite);
      }

      const imagePath = noteData.image || "modules/investigation-board/assets/newhandout.webp";
      try {
        const texture = await PIXI.Assets.load(imagePath);
        if (texture && this.photoImageSprite && this.photoImageSprite.parent) {
          this.photoImageSprite.texture = texture;

          // Scale image to fit drawing bounds while maintaining aspect ratio
          const textureRatio = texture.width / texture.height;
          const drawingRatio = drawingWidth / drawingHeight;

          if (textureRatio > drawingRatio) {
            // Image is wider - fit to width
            this.photoImageSprite.width = drawingWidth;
            this.photoImageSprite.height = drawingWidth / textureRatio;
          } else {
            // Image is taller - fit to height
            this.photoImageSprite.height = drawingHeight;
            this.photoImageSprite.width = drawingHeight * textureRatio;
          }

          // Center the image within the drawing bounds
          this.photoImageSprite.position.set(
            (drawingWidth - this.photoImageSprite.width) / 2,
            (drawingHeight - this.photoImageSprite.height) / 2
          );

          // Ensure mask is disabled for handouts
          this.photoImageSprite.mask = null;
          if (this.photoMask) this.photoMask.visible = false;

          // Respect document.hidden — players never see it, GM gets dimmed via parent alpha (_getTargetAlpha → 0.4)
          const hiddenForPlayer = this.document.hidden && !game.user.isGM;
          this.photoImageSprite.visible = !hiddenForPlayer;
          this.photoImageSprite.alpha = 1;
          this.photoImageSprite.renderable = !hiddenForPlayer;
        }
      } catch (err) {
        warnTextureLoadFailedOnce("handout image", imagePath, err);
        if (this.photoImageSprite) {
          this.photoImageSprite.texture = PIXI.Texture.EMPTY;
        }
      }

      // --- Pin Sprite (managed by updatePins, just load texture here) ---
      await this._loadPinTexture(noteData);

      // Hide text sprites (handouts don't have text)
      if (this.noteText) this.noteText.visible = false;

      await this._loadStampTexture(noteData);
      return; // Early exit for handout notes
    }
    
    // STANDARD LAYOUT (Modern photo notes, sticky, index, etc.)
    // Use document shape dimensions as the authoritative size — they match the settings
    // at creation time and correctly reflect any subsequent scaling by the user.
    const width = this.document.shape.width
      || (isPhoto
        ? game.settings.get(MODULE_ID, "photoNoteWidth")
        : isIndex
          ? game.settings.get(MODULE_ID, "indexNoteWidth") || 600
          : game.settings.get(MODULE_ID, "stickyNoteWidth"));

    const height = this.document.shape.height
      || (isPhoto
        ? Math.round(width / (225 / 290))
        : isIndex
          ? Math.round(width / (600 / 400))
          : width);
    
    // Background Image: resolved from the active board theme (classic corkboard, sci-fi holo, ...)
    const themeBackgrounds = getActiveTheme().noteBackgrounds;
    const bgImage = isPhoto ? themeBackgrounds.photo
                  : isIndex ? themeBackgrounds.index
                  : themeBackgrounds.sticky;
    
    if (!this.bgSprite) {
      this.bgSprite = new PIXI.Sprite();
      this.shape.addChild(this.bgSprite);
    }

    // --- Background Shadow ---
    if (!this.bgShadow) {
      this.bgShadow = new PIXI.Sprite();
      this.shape.addChildAt(this.bgShadow, 0); // Behind the background
    }
    
    try {
      const texture = await PIXI.Assets.load(bgImage);
      if (texture) {
        // Update shadow
        if (this.bgShadow && !this.bgShadow.destroyed) {
          this.bgShadow.texture = texture;
          this.bgShadow.width = width;
          this.bgShadow.height = height;
          try { this.bgShadow.tint = 0x000000; } catch(e) {}
          this.bgShadow.alpha = 0.4;
          this.bgShadow.position.set(6, 6);
          applyCachedBlurFilter(this.bgShadow, 3);
        }

        if (this.bgSprite && !this.bgSprite.destroyed) {
          this.bgSprite.texture = texture;
          this.bgSprite.width = width;
          this.bgSprite.height = height;

          // Apply tint for sticky notes
          if (noteData.type === "sticky") {
            const tintColor = noteData.tint || "#ffffff";
            try {
              this.bgSprite.tint = tintColor;
            } catch (e) {
              this.bgSprite.tint = 0xFFFFFF;
            }
          } else {
            this.bgSprite.tint = 0xFFFFFF;
          }
        }
      }
    } catch (err) {
      warnTextureLoadFailedOnce("background texture", bgImage, err);
      if (this.bgSprite) {
        this.bgSprite.texture = PIXI.Texture.EMPTY;
      }
    }
    
    // --- Foreground (User-Assigned) Photo ---
    if (isPhoto) {
      const fgImage = noteData.image || "modules/investigation-board/assets/placeholder.webp";
      if (!this.photoImageSprite || this.photoImageSprite.destroyed) {
        if (this.photoImageSprite) this.photoImageSprite = null;
        this.photoImageSprite = new PIXI.Sprite();
        this.shape.addChild(this.photoImageSprite);
      }
      try {
        const texture = await PIXI.Assets.load(fgImage);
        if (texture && this.photoImageSprite && !this.photoImageSprite.destroyed) {
          this.photoImageSprite.texture = texture;
          
          // Calculate available frame space inside the polaroid
          const widthOffset = width * 0.13333;
          const heightOffset = height * 0.30246;
          const frameWidth = width - widthOffset;
          const frameHeight = height - heightOffset;

          // Use center-top positioning logic
          const textureRatio = texture.width / texture.height;
          const frameRatio = frameWidth / frameHeight;

          let spriteWidth, spriteHeight, offsetX, offsetY;

          if (textureRatio > frameRatio) {
            // Case 1: Image is wider than frame
            // Fit by height, center horizontally
            spriteHeight = frameHeight;
            spriteWidth = frameHeight * textureRatio;
            offsetX = (frameWidth - spriteWidth) / 2; // Center horizontally
            offsetY = 0; // Top aligned
          } else {
            // Case 2: Image is taller than frame (Standard Portrait)
            // Fit by width, crop from bottom
            spriteWidth = frameWidth;
            spriteHeight = frameWidth / textureRatio;
            offsetX = 0; 
            offsetY = 0; // Top aligned - KEEPS HEAD VISIBLE
          }

          // Apply size and position
          this.photoImageSprite.width = spriteWidth;
          this.photoImageSprite.height = spriteHeight;
          this.photoImageSprite.position.set(widthOffset / 2 + offsetX, heightOffset / 2 + offsetY);

          // Apply Mask to clip overflow
          if (!this.photoMask) {
            this.photoMask = new PIXI.Graphics();
            this.shape.addChild(this.photoMask);
          }
          this.photoMask.clear();
          this.photoMask.beginFill(0xffffff);
          this.photoMask.drawRect(widthOffset / 2, heightOffset / 2, frameWidth, frameHeight);
          this.photoMask.endFill();
          this.photoImageSprite.mask = this.photoMask;
          this.photoMask.visible = true;
          this.photoImageSprite.visible = true;
        }
      } catch (err) {
        warnTextureLoadFailedOnce("foreground texture", fgImage, err);
        if (this.photoImageSprite) {
          this.photoImageSprite.texture = PIXI.Texture.EMPTY;
        }
      }
    } else if (this.photoImageSprite) {
      this.photoImageSprite.visible = false;
      if (this.photoMask) this.photoMask.visible = false;
    }
    
    // --- Pin Handling (managed by updatePins, just load texture here) ---
    await this._loadPinTexture(noteData);

    // Default text layout.
    // Font size is anchored to the settings-based note width, NOT the document shape width.
    // This means scaling the note frame (via the scale handle) gives more text area without
    // changing the character size — the user controls size explicitly via the edit panel.
    const font = noteData.font || game.settings.get(MODULE_ID, "font");
    const fontSize = computeNoteFontSize(noteData.type, font, noteData.fontSize);
    const textStyle = new PIXI.TextStyle({
      fontFamily: font,
      fontSize: fontSize,
      fill: resolveInk(noteData.textColor),
      wordWrap: true,
      wordWrapWidth: width - 2, // Uses document shape width — scaling adds more wrap space
      align: "center",
    });
    const rawText = noteData.text || "Default Text";
    let truncatedText;
    if (game.settings.get(MODULE_ID, "autoFitText")) {
      // Shrink the font (down to 40 %) so long notes stay readable instead of being cut.
      const area = getNoteTextArea(noteData.type, width, height);
      textStyle.wordWrapWidth = area.width;
      const fitted = fitTextToArea(rawText, textStyle, area, fontSize * 0.4);
      textStyle.fontSize = fitted.fontSize;
      truncatedText = fitted.text;
    } else {
      truncatedText = truncateText(rawText, font, noteData.type, fontSize, width, height);
    }
    if (!this.noteText || this.noteText.destroyed) {
      this.noteText = new PIXI.Text(truncatedText, textStyle);
      this.noteText.anchor.set(0.5);
      this.shape.addChild(this.noteText);
    } else {
      this.noteText.anchor.set(0.5); // reset in case this sprite was previously used by a document note
      this.noteText.style = textStyle;
      this.noteText.text = truncatedText;
    }
    if (this.noteText && !this.noteText.destroyed) {
      // Offset scales with height so caption stays anchored in the white strip at any note size
      const photoTextOffset = height * (25 / 290);
      if (!isPhoto && noteData.textPosition === "top") {
        // Title at the top: a big note used as a zone keeps its middle free
        this.noteText.anchor.set(0.5, 0);
        this.noteText.position.set(width / 2, Math.max(28, height * 0.06));
      } else {
        this.noteText.anchor.set(0.5);
        this.noteText.position.set(width / 2, isPhoto ? height - photoTextOffset : height / 2);
      }
    }

    await this._loadStampTexture(noteData);
  }

  /**
   * Center point of this note's pin, in world coordinates. Single source of truth for
   * pin placement — consumed by connection-line drawing, updatePins(), and pin-drag.
   * @param {number} [x] - Override for this.document.x (used for live drag previews
   *   before the position is committed to the document).
   * @param {number} [y] - Override for this.document.y.
   */
  /**
   * Timeline note: a strip of kraft paper with an arrow across it and one tick per
   * line of the note's text (a date, an event...), labels alternating above / below.
   */
  async _drawTimeline(noteData) {
    for (const key of ["bgShadow", "bgSprite", "photoImageSprite", "photoMask", "noteText"]) {
      const sprite = this[key];
      if (!sprite) continue;
      sprite.parent?.removeChild(sprite);
      if (!sprite.destroyed) sprite.destroy();
      this[key] = null;
    }
    if (!this.timelineGfx || this.timelineGfx.destroyed) {
      this.timelineGfx = new PIXI.Container();
      this.shape.addChild(this.timelineGfx);
    }
    for (const child of this.timelineGfx.removeChildren()) child.destroy?.({ children: true });

    const w = this.document.shape.width || 900;
    const h = this.document.shape.height || 220;
    const ink = resolveInk(noteData.textColor);
    const inkNum = typeof ink === "string" ? parseInt(ink.replace("#", ""), 16) : Number(ink) || 0;
    const g = new PIXI.Graphics();

    // Paper strip with a soft shadow
    g.beginFill(0x000000, 0.18);
    g.drawRect(6, 6, w, h);
    g.endFill();
    g.beginFill(0xe6d3a8, 1);
    g.drawRect(0, 0, w, h);
    g.endFill();

    // Arrow across the middle
    const midY = h / 2;
    const left = w * 0.04, right = w * 0.96;
    const lw = Math.max(3, h * 0.025);
    g.lineStyle(lw, inkNum, 1);
    g.moveTo(left, midY);
    g.lineTo(right - lw * 3, midY);
    g.lineStyle(0);
    g.beginFill(inkNum, 1);
    g.drawPolygon([right, midY, right - lw * 5, midY - lw * 2.5, right - lw * 5, midY + lw * 2.5]);
    g.endFill();

    // One tick per line of text
    const entries = timelineEntries(noteData.text);
    const n = entries.length;
    const first = w * 0.1, last = w * 0.86;
    const step = n > 1 ? (last - first) / (n - 1) : 0;
    const fontSize = (noteData.fontSize || 14) * (h / 220);
    this.timelineGfx.addChild(g);
    entries.forEach((label, i) => {
      const x = n > 1 ? first + step * i : (first + last) / 2;
      const above = i % 2 === 0;
      g.lineStyle(lw, inkNum, 1);
      g.moveTo(x, midY - h * 0.08);
      g.lineTo(x, midY + h * 0.08);
      g.lineStyle(0);
      g.beginFill(inkNum, 1);
      g.drawCircle(x, midY, lw * 1.6);
      g.endFill();
      const text = new PIXI.Text(label, new PIXI.TextStyle({
        fontFamily: noteData.font || game.settings.get(MODULE_ID, "font"),
        fontSize, fill: ink, align: "center", wordWrap: true,
        wordWrapWidth: Math.max(n > 1 ? step * 1.9 : w * 0.8, 40),
      }));
      text.anchor.set(0.5, above ? 1 : 0);
      text.position.set(x, above ? midY - h * 0.11 : midY + h * 0.11);
      this.timelineGfx.addChild(text);
    });

    await this._loadPinTexture(noteData);
    await this._loadStampTexture(noteData);
  }

  /**
   * Checklist note: a lined notepad page, one box per line of text ("[x]" = ticked:
   * box checked, line struck through), "# Title" lines as headings. The boxes' areas
   * are kept in _ibChecklistRows (note-local, unrotated) for the click test.
   */
  async _drawChecklist(noteData) {
    for (const key of ["bgShadow", "bgSprite", "photoImageSprite", "photoMask", "noteText"]) {
      const sprite = this[key];
      if (!sprite) continue;
      sprite.parent?.removeChild(sprite);
      if (!sprite.destroyed) sprite.destroy();
      this[key] = null;
    }
    if (!this.checklistGfx || this.checklistGfx.destroyed) {
      this.checklistGfx = new PIXI.Container();
      this.shape.addChild(this.checklistGfx);
    }
    for (const child of this.checklistGfx.removeChildren()) child.destroy?.({ children: true });

    const w = this.document.shape.width || 320;
    const h = this.document.shape.height || 400;
    const ink = resolveInk(noteData.textColor);
    const inkNum = typeof ink === "string" ? parseInt(ink.replace("#", ""), 16) : Number(ink) || 0;
    const paper = parseInt(String(noteData.tint || "#fdf6d8").replace("#", ""), 16);
    const k = w / 320;
    const font = noteData.font || game.settings.get(MODULE_ID, "font");
    const items = checklistItems(noteData.text);

    const g = new PIXI.Graphics();
    g.beginFill(0x000000, 0.18); g.drawRect(6, 6, w, h); g.endFill();
    g.beginFill(paper, 1); g.drawRect(0, 0, w, h); g.endFill();
    // Ruled lines and the red margin
    const rule = 28 * k;
    g.lineStyle(Math.max(1, k), 0x8fb4d9, 0.45);
    for (let ry = rule * 1.6; ry < h - 4; ry += rule) { g.moveTo(0, ry); g.lineTo(w, ry); }
    g.lineStyle(Math.max(1.5, 1.5 * k), 0xd9534f, 0.6);
    g.moveTo(34 * k, 0); g.lineTo(34 * k, h);
    this.checklistGfx.addChild(g);

    // Layout, shrinking the text until it fits (down to half size)
    const Metrics = PIXI.CanvasTextMetrics ?? PIXI.TextMetrics;
    const left = 44 * k, right = w - 14 * k, top = 18 * k, bottom = h - 14 * k;
    const layout = (scale) => {
      const size = (noteData.fontSize || 16) * k * scale;
      const box = size * 0.95;
      const textX = left + box + size * 0.5;
      let y = top;
      const rows = [];
      for (const item of items) {
        const style = new PIXI.TextStyle({
          fontFamily: font, fontSize: item.heading ? size * 1.15 : size, fill: ink,
          fontWeight: item.heading ? "bold" : "normal",
          wordWrap: true, wordWrapWidth: Math.max(item.heading ? right - left : right - textX, 20),
          lineHeight: (item.heading ? size * 1.15 : size) * 1.3,
        });
        const m = Metrics.measureText(item.text || " ", style);
        const lines = Math.max(1, m.lines?.length ?? 1);
        const height = Math.max(m.height ?? 0, lines * style.lineHeight);
        rows.push({ item, style, y, height, lines, box, textX, size });
        y += height + size * 0.45;
      }
      return { rows, end: y };
    };
    let scale = 1, plan = layout(1);
    while (plan.end > bottom && scale > 0.5) { scale -= 0.08; plan = layout(scale); }

    this._ibChecklistRows = [];
    for (const r of plan.rows) {
      const { item, style, y, box, textX, size } = r;
      const text = new PIXI.Text(item.text, style);
      text.position.set(item.heading ? left : textX, y);
      if (item.done) text.alpha = 0.55;
      this.checklistGfx.addChild(text);
      if (item.heading) continue;
      const by = y + (style.lineHeight - box) / 2;
      g.lineStyle(Math.max(1.5, size * 0.1), inkNum, 0.9);
      g.beginFill(0xffffff, 0.35);
      g.drawRect(left, by, box, box);
      g.endFill();
      if (item.done) {
        g.lineStyle(Math.max(2, size * 0.16), inkNum, 1);
        g.moveTo(left + box * 0.18, by + box * 0.52);
        g.lineTo(left + box * 0.42, by + box * 0.78);
        g.lineTo(left + box * 0.86, by + box * 0.2);
        // Strike through every wrapped row of the line
        g.lineStyle(Math.max(1.5, size * 0.09), inkNum, 0.7);
        const textW = Math.min(right - textX, text.width || right - textX);
        for (let i = 0; i < r.lines; i++) {
          const sy = y + style.lineHeight * (i + 0.55);
          g.moveTo(textX - size * 0.1, sy);
          g.lineTo(textX + textW + size * 0.1, sy);
        }
      }
      const pad = size * 0.35;
      this._ibChecklistRows.push({ line: item.line, x0: left - pad, x1: left + box + pad, y0: by - pad, y1: by + box + pad });
    }

    await this._loadPinTexture(noteData);
    await this._loadStampTexture(noteData);
  }

  _getPinPosition(x = this.document.x, y = this.document.y) {
    const noteData = this.document.flags[MODULE_ID];
    if (!noteData) return { x, y };

    const noteWidth = this.document.shape.width || 200;
    const noteHeight = this.document.shape.height || 200;

    if (noteData.type === "pin") {
      return {
        x: x + noteWidth / 2,
        y: y + noteHeight / 2
      };
    }

    // Default spot (handout: near the top edge; sticky, photo, index, media: centered
    // horizontally, near the top), turned with the note. The per-note pinOffsetX/Y
    // (set by Shift-dragging the pin) stays in world space, so pin dragging still
    // follows the cursor on a rotated note.
    const base = this._rotateAroundCenter(
      x + noteWidth / 2,
      noteData.type === "handout" ? y + noteHeight * 0.05 + 20 : y + 23,
      x, y,
    );
    return {
      x: base.x + (noteData.pinOffsetX ?? 0),
      y: base.y + (noteData.pinOffsetY ?? 0)
    };
  }

  /**
   * Turn a world point that belongs to the unrotated note at (x, y) by the note's
   * rotation around its centre, so pins and anchors stay on a tilted note.
   */
  _rotateAroundCenter(px, py, x = this.document.x, y = this.document.y) {
    const deg = this.document.rotation ?? 0;
    if (!deg) return { x: px, y: py };
    const w = this.document.shape.width || 0;
    const h = this.document.shape.height || 0;
    const cx = x + w / 2, cy = y + h / 2;
    const a = deg * Math.PI / 180;
    const dx = px - cx, dy = py - cy;
    return {
      x: cx + dx * Math.cos(a) - dy * Math.sin(a),
      y: cy + dx * Math.sin(a) + dy * Math.cos(a),
    };
  }

  /**
   * Center point of one of the note's 4 edge-anchor points (circuit/sci-fi connection
   * style only — classic/yarn mode always uses _getPinPosition() instead). Pure
   * bounding-box edge-midpoint math, deliberately simpler than _getPinPosition()'s
   * type-conditional offsets since these anchors are a new, consistent concept.
   * "pin"-type notes are just a single dot with no meaningful sides, so they always
   * resolve to their center regardless of which anchor was requested/stored — keeps
   * them visually identical to _getPinPosition() in every render/hit-test path.
   * @param {"top"|"right"|"bottom"|"left"} anchor
   * @param {number} [x] - Override for this.document.x (drag preview).
   * @param {number} [y] - Override for this.document.y.
   */
  _getAnchorPosition(anchor, x = this.document.x, y = this.document.y) {
    const noteData = this.document.flags[MODULE_ID];
    const w = this.document.shape.width || 40;
    const h = this.document.shape.height || 40;
    if (noteData?.type === "pin") {
      return { x: x + w / 2, y: y + h / 2 };
    }
    let p;
    switch (anchor) {
      case "right":  p = { x: x + w,     y: y + h / 2 }; break;
      case "bottom": p = { x: x + w / 2, y: y + h     }; break;
      case "left":   p = { x: x,         y: y + h / 2 }; break;
      default:       p = { x: x + w / 2, y: y         }; // "top"
    }
    return this._rotateAroundCenter(p.x, p.y, x, y);
  }

  /**
   * Convert this pin-only note into a different note type, keeping connections and linkedObject.
   */
  /**
   * Convert this pin-only note into a different note type.
   * Deletes the pin and creates a fresh note of the target type at the same position,
   * preserving connections and the linked object.
   */
  async _convertToNoteType(targetType) {
    // Capture everything we need before the delete destroys the document
    const existing  = this.document.flags[MODULE_ID] || {};
    const savedX    = this.document.x;
    const savedY    = this.document.y;
    const savedConns = (existing.connections || []).slice();
    const savedLink  = existing.linkedObject || "";
    const pinId      = this.document.id;

    // Create the replacement note FIRST — if this fails (or the requesting user lacks
    // DRAWING_CREATE and the socket round-trip comes back empty), abort before the
    // pin and its connections are touched.
    // createNote() handles all dimensions, fill, defaults, and opens the edit sheet.
    const { createNote } = await import("../utils/creation-utils.js");
    const newDoc = await createNote(targetType, { x: savedX, y: savedY });

    if (!newDoc?.id) {
      ui.notifications.error(t("IB.Notify.ConvertFailed"));
      return;
    }

    // Restore outgoing connections and linked object on the new note, and re-point
    // incoming connections from the old pin ID to the new note ID. These target
    // different documents, so run them concurrently.
    const updates = {};
    if (savedLink)         updates[`flags.${MODULE_ID}.linkedObject`] = savedLink;
    if (savedConns.length) updates[`flags.${MODULE_ID}.connections`]  = savedConns;

    await Promise.all([
      Object.keys(updates).length ? collaborativeUpdate(newDoc.id, updates) : null,
      updateIncomingConnections(pinId, c => ({ ...c, targetId: newDoc.id }))
    ]);

    // Delete the pin last — replacement note and all remaps are confirmed to exist now.
    await collaborativeDelete(pinId);
  }
}

/**
 * Returns true if the given media note flags describe a video (not audio) note.
 * Detection is based on the videoPath field — if set, it's a video note regardless
 * of extension. The extension check on videoPath is a belt-and-suspenders guard.
 * @param {object} noteData  flags[MODULE_ID] from a media note
 */
export function isVideoMedia(noteData) {
  if (!noteData?.videoPath) return false;
  const ext = noteData.videoPath.split(".").pop().toLowerCase();
  return VIDEO_EXTENSIONS.includes(ext);
}

/** The ticks of a timeline note: one per non-empty line of its text. */
export function timelineEntries(text) {
  return String(text ?? "").split("\n").map(l => l.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Checklist text: one item per line. "[x] text" = ticked, "[ ] text" or plain text =
// not ticked, "# text" = a heading. Ticking rewrites only that line's prefix.
// ---------------------------------------------------------------------------
const CHECK_PREFIX = /^\s*\[( |x|X)?\]\s*/;

export function checklistItems(text) {
  return String(text ?? "").split("\n").map((raw, line) => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith("#")) return { line, heading: true, done: false, text: trimmed.replace(/^#+\s*/, "") };
    const m = CHECK_PREFIX.exec(raw);
    return { line, heading: false, done: !!m && /x/i.test(m[1] ?? ""), text: m ? raw.slice(m[0].length).trim() : trimmed };
  }).filter(Boolean);
}

export function toggleChecklistText(text, line) {
  const lines = String(text ?? "").split("\n");
  const raw = lines[line];
  if (raw === undefined || !raw.trim() || raw.trim().startsWith("#")) return text;
  const m = CHECK_PREFIX.exec(raw);
  const done = !!m && /x/i.test(m[1] ?? "");
  const body = m ? raw.slice(m[0].length) : raw.trim();
  lines[line] = `${done ? "[ ]" : "[x]"} ${body}`;
  return lines.join("\n");
}
