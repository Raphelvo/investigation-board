import { MODULE_ID, DEFAULT_PIN_FOLDER, DEFAULT_STAMP_FOLDER, DEFAULT_CONNECTION_LINE_WIDTH, DEFAULT_STAMP_TINT, DEFAULT_BOARD_THEME, DEFAULT_CONNECTION_LINE_STYLE, THEME_ASSETS } from "./config.js";
import { invalidatePinFilesCache, invalidateStampFilesCache } from "./utils/helpers.js";
import { NoteDefaultsDialog } from "./apps/note-defaults-dialog.js";
import { AppearanceDialog } from "./apps/appearance-dialog.js";
import { SetupWarningDialog } from "./apps/setup-warning.js";
import { refreshCaseUI } from "./utils/case-files.js";
import { t } from "./utils/i18n.js";

export const registerSettings = function() {

  const refreshAllDrawings = () => {
    if (canvas.drawings) {
      canvas.drawings.placeables.forEach(drawing => {
        if (drawing.document.flags[MODULE_ID]) {
          drawing.refresh();
        }
      });
    }
  };

  // -------------------------------------------------------------------------
  // Dialog buttons
  // -------------------------------------------------------------------------
  game.settings.registerMenu(MODULE_ID, "appearanceDefaults", {
    name: "IB.Settings.appearanceDefaults.Name",
    label: "IB.Settings.appearanceDefaults.Label",
    hint: "IB.Settings.appearanceDefaults.Hint",
    icon: "fas fa-palette",
    type: AppearanceDialog,
    restricted: false
  });

  game.settings.registerMenu(MODULE_ID, "playerSetup", {
    name: "IB.Settings.playerSetup.Name",
    label: "IB.Settings.playerSetup.Label",
    hint: "IB.Settings.playerSetup.Hint",
    icon: "fas fa-user-lock",
    type: SetupWarningDialog,
    restricted: true
  });

  game.settings.registerMenu(MODULE_ID, "noteDefaults", {
    name: "IB.Settings.noteDefaults.Name",
    label: "IB.Settings.noteDefaults.Label",
    hint: "IB.Settings.noteDefaults.Hint",
    icon: "fas fa-sliders",
    type: NoteDefaultsDialog,
    restricted: true
  });

  // -------------------------------------------------------------------------
  // Scale & Layout
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "autoScale", {
    name: "IB.Settings.autoScale.Name",
    hint: "IB.Settings.autoScale.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "sceneScale", {
    name: "IB.Settings.sceneScale.Name",
    hint: "IB.Settings.sceneScale.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0.3, max: 2.5, step: 0.1 },
    default: 1.0,
    onChange: () => refreshAllDrawings()
  });

  // -------------------------------------------------------------------------
  // Appearance — managed via the Appearance dialog
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "boardTheme", {
    name: "IB.Settings.boardTheme.Name",
    hint: "IB.Settings.boardTheme.Hint",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_BOARD_THEME,
    onChange: async (value) => {
      const theme = THEME_ASSETS[value] || THEME_ASSETS[DEFAULT_BOARD_THEME];
      // Cascade: point the existing pin/stamp folder settings at this theme's folder,
      // set a sane default connection line style and font, and update this client's own
      // default ink color (index/doc backgrounds are dark in some themes — a stale black
      // default would be invisible). Each of these has its own onChange that invalidates
      // caches / refreshes drawings. defaultInkColor is client-scoped, so that one line
      // only ever touches the executing client's own local preference, never another
      // player's; font/pinImagesFolder/stampImagesFolder/connectionLineStyle are world-
      // scoped, same as boardTheme itself. A note's own font/textColor flag still
      // overrides these global defaults, same as before theming existed.
      await game.settings.set(MODULE_ID, "pinImagesFolder", theme.pinFolder);
      await game.settings.set(MODULE_ID, "stampImagesFolder", theme.stampFolder);
      await game.settings.set(MODULE_ID, "connectionLineStyle", value === "scifi" ? "circuit" : "yarn");
      await game.settings.set(MODULE_ID, "defaultInkColor", theme.defaultInk);
      if (theme.defaultFont) await game.settings.set(MODULE_ID, "font", theme.defaultFont);
      refreshAllDrawings();
    }
  });

  game.settings.register(MODULE_ID, "font", {
    name: "IB.Settings.font.Name",
    scope: "world",
    config: false,
    type: String,
    default: "Rock Salt",
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "baseFontSize", {
    name: "IB.Settings.baseFontSize.Name",
    scope: "world",
    config: false,
    type: Number,
    default: 16,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "defaultNoteColor", {
    name: "IB.Settings.defaultNoteColor.Name",
    scope: "client",
    config: false,
    type: String,
    default: "#ffffff"
  });

  game.settings.register(MODULE_ID, "defaultInkColor", {
    name: "IB.Settings.defaultInkColor.Name",
    scope: "client",
    config: false,
    type: String,
    default: "#000000"
  });

  game.settings.register(MODULE_ID, "pinColor", {
    name: "IB.Settings.pinColor.Name",
    scope: "world",
    config: false,
    type: String,
    default: "random",
    onChange: () => {
      if (canvas.drawings) {
        canvas.drawings.placeables.forEach(drawing => drawing.refresh());
      }
    }
  });

  game.settings.register(MODULE_ID, "pinImagesFolder", {
    name: "IB.Settings.pinImagesFolder.Name",
    hint: "IB.Settings.pinImagesFolder.Hint",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_PIN_FOLDER,
    onChange: () => {
      invalidatePinFilesCache();
      refreshAllDrawings();
    }
  });

  game.settings.register(MODULE_ID, "stampTint", {
    name: "IB.Settings.stampTint.Name",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_STAMP_TINT,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "stampImagesFolder", {
    name: "IB.Settings.stampImagesFolder.Name",
    hint: "IB.Settings.stampImagesFolder.Hint",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_STAMP_FOLDER,
    onChange: () => {
      invalidateStampFilesCache();
      refreshAllDrawings();
    }
  });

  game.settings.register(MODULE_ID, "connectionLineWidth", {
    name: "IB.Settings.connectionLineWidth.Name",
    scope: "world",
    config: false,
    type: Number,
    default: DEFAULT_CONNECTION_LINE_WIDTH,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "connectionLineStyle", {
    name: "IB.Settings.connectionLineStyle.Name",
    hint: "IB.Settings.connectionLineStyle.Hint",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_CONNECTION_LINE_STYLE,
    onChange: () => refreshAllDrawings()
  });

  // -------------------------------------------------------------------------
  // Selection & Interaction
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "showSelectionControls", {
    name: "IB.Settings.showSelectionControls.Name",
    hint: "IB.Settings.showSelectionControls.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "autoFitText", {
    name: "IB.Settings.autoFitText.Name",
    hint: "IB.Settings.autoFitText.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "growNotesToFit", {
    name: "IB.Settings.growNotesToFit.Name",
    hint: "IB.Settings.growNotesToFit.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "snapNotes", {
    name: "IB.Settings.snapNotes.Name",
    hint: "IB.Settings.snapNotes.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, "askYarnColor", {
    name: "IB.Settings.askYarnColor.Name",
    hint: "IB.Settings.askYarnColor.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "helpHintShown", {
    name: "IB.Settings.helpHintShown.Name",
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, "allowScaling", {
    name: "IB.Settings.allowScaling.Name",
    hint: "IB.Settings.allowScaling.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => refreshAllDrawings()
  });

  // -------------------------------------------------------------------------
  // Journal Clues
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "cluePhotoDefault", {
    name: "IB.Settings.cluePhotoDefault.Name",
    hint: "IB.Settings.cluePhotoDefault.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  // -------------------------------------------------------------------------
  // Advanced
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "characterNameKey", {
    name: "IB.Settings.characterNameKey.Name",
    hint: "IB.Settings.characterNameKey.Hint",
    scope: "world",
    config: true,
    default: "prototypeToken.name",
    type: String,
  });

  // Case Files — GM organizer (entries + groups). See utils/case-files.js.
  game.settings.register(MODULE_ID, "caseFiles", {
    scope: "world",
    config: false,
    type: Object,
    default: { entries: {}, groups: {} },
    onChange: () => refreshCaseUI()
  });

  // Revelation maps: alternate maps (stored as "sights") = named map layers only their seers
  // see ({[id]: {id, name, item: {name, img}|null, users: [userId], sort}}). See utils/revelation.js.
  game.settings.register(MODULE_ID, "sights", {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });

  // Revelation maps: scene transition played when a player's map switches to/from an
  // alternate map, unless the alternate map has its own (a CONFIG.Canvas.sceneTransitions id, or "none").
  game.settings.register(MODULE_ID, "mapsTransition", {
    scope: "world",
    config: false,
    type: String,
    default: "fade"
  });

  // Maps tab: the Alternate Maps section folded away, per GM.
  game.settings.register(MODULE_ID, "mapsAltCollapsed", {
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });

  // Case Files row order inside each group, per GM: "manual" (GM order) | "kind" | "alpha".
  game.settings.register(MODULE_ID, "caseFilesView", {
    scope: "client",
    config: false,
    type: String,
    default: "manual",
    onChange: () => foundry.applications.instances.get("ib-case-files")?.render()
  });

  // Legacy "Discovered" entries; migrated into caseFiles on the active GM's first ready.
  game.settings.register(MODULE_ID, "revealedAssets", {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });

  // True once the recommended player permissions were auto-applied on first run.
  game.settings.register(MODULE_ID, "setupInitialized", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, "showSetupWarning", {
    name: "IB.Settings.showSetupWarning.Name",
    hint: "IB.Settings.showSetupWarning.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  // -------------------------------------------------------------------------
  // Hidden — managed via the Note Defaults dialog
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "stickyNoteWidth", {
    name: "IB.Settings.stickyNoteWidth.Name",
    scope: "world",
    config: false,
    type: Number,
    default: 200,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "photoNoteWidth", {
    name: "IB.Settings.photoNoteWidth.Name",
    scope: "world",
    config: false,
    type: Number,
    default: 225,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "indexNoteWidth", {
    name: "IB.Settings.indexNoteWidth.Name",
    scope: "world",
    config: false,
    type: Number,
    default: 600,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "handoutNoteWidth", {
    name: "IB.Settings.handoutNoteWidth.Name",
    scope: "world",
    config: false,
    type: Number,
    default: 400,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "handoutNoteHeight", {
    name: "IB.Settings.handoutNoteHeight.Name",
    scope: "world",
    config: false,
    type: Number,
    default: 400,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "stickyNoteDefaultText", {
    name: "IB.Settings.stickyNoteDefaultText.Name",
    scope: "world",
    config: false,
    type: String,
    default: "Clue"
  });

  game.settings.register(MODULE_ID, "photoNoteDefaultText", {
    name: "IB.Settings.photoNoteDefaultText.Name",
    scope: "world",
    config: false,
    type: String,
    default: "Suspect/Place"
  });

  game.settings.register(MODULE_ID, "indexNoteDefaultText", {
    name: "IB.Settings.indexNoteDefaultText.Name",
    scope: "world",
    config: false,
    type: String,
    default: "Notes"
  });

  game.settings.register(MODULE_ID, "mediaNoteDefaultText", {
    name: "IB.Settings.mediaNoteDefaultText.Name",
    scope: "world",
    config: false,
    type: String,
    default: "Audio Recording"
  });

  // -------------------------------------------------------------------------
  // Section headers injected into the settings config UI
  // -------------------------------------------------------------------------
  Hooks.on("renderSettingsConfig", (_app, html) => {
    if (!html) return;
    const inject = (settingKey, label) => {
      const el = html.querySelector(`[data-setting-id="${MODULE_ID}.${settingKey}"]`);
      if (!el) return;
      const h = document.createElement("h3");
      h.className = "ib-settings-header";
      h.textContent = label;
      el.before(h);
    };
    inject("autoScale",             t("IB.Settings.Section.Scale"));
    inject("showSelectionControls", t("IB.Settings.Section.Selection"));
    inject("cluePhotoDefault",      t("IB.Settings.Section.JournalClues"));
    inject("characterNameKey",      t("IB.Settings.Section.Advanced"));
  });
};
