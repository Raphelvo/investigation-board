import { MODULE_ID } from "../config.js";
import { t } from "../utils/i18n.js";

/**
 * Built-in help: a panel listing every gesture and shortcut of the board.
 * Opened from the toolbar "?" button or Shift + H; closed with Escape, the ×,
 * or a click outside. A one-time hint points new users to it.
 */

export const HELP_SECTIONS = [
  ["IB.Help.Section.Create", [
    ["IB.Help.DoubleClickEmpty", "IB.Help.NewStickyThere"],
    ["IB.Help.RightClickEmpty", "IB.Help.ChooseKind"],
    ["IB.Help.ToolbarButtons", "IB.Help.ToolbarTypes"],
  ]],
  ["IB.Help.Section.Notes", [
    ["IB.Help.Drag", "IB.Help.Move"],
    ["IB.Help.DoubleClick", "IB.Help.LookClose"],
    ["IB.Help.RightClick", "IB.Help.NoteMenu"],
    ["IB.Help.AltWheel", "IB.Help.Resize"],
    ["IB.Help.AltShiftWheel", "IB.Help.Turn"],
    ["IB.Help.ClickBox", "IB.Help.ClickBoxWhat"],
  ]],
  ["IB.Help.Section.Arrange", [
    ["IB.Help.DragNear", "IB.Help.SnapWhat"],
    ["IB.Help.RightClickSelection", "IB.Help.AlignWhat"],
    ["IB.Help.FrameMenu", "IB.Help.FrameWhat"],
    ["IB.Help.AltDrag", "IB.Help.AltDragWhat"],
  ]],
  ["IB.Help.Section.Board", [
    ["IB.Help.CtrlF", "IB.Help.SearchWhat"],
    ["IB.Help.LockButton", "IB.Help.LockWhat"],
  ]],
  ["IB.Help.Section.Strings", [
    ["IB.Help.ClickPins", "IB.Help.PullString"],
    ["IB.Help.RightClickString", "IB.Help.StringMenu"],
    ["IB.Help.ShiftDragPin", "IB.Help.MovePin"],
  ]],
  ["IB.Help.Section.Focus", [
    ["IB.Help.FKey", "IB.Help.FocusWhat"],
    ["IB.Help.CtrlWheel", "IB.Help.RankWhat"],
    ["IB.Help.Esc", "IB.Help.LeaveFocus"],
  ]],
  ["IB.Help.Section.Undo", [
    ["IB.Help.UndoKey", "IB.Help.UndoWhat"],
    ["IB.Help.RedoKey", "IB.Help.RedoWhat"],
  ]],
];

export function isHelpOpen() {
  return !!document.getElementById("ib-board-help");
}

export function closeHelp() {
  document.getElementById("ib-board-help")?._ibClose?.();
}

export function openHelp() {
  if (isHelpOpen()) return document.getElementById("ib-board-help");
  const panel = document.createElement("div");
  panel.id = "ib-board-help";
  const sections = HELP_SECTIONS.map(([title, rows]) => `
    <section>
      <h3>${t(title)}</h3>
      <table>${rows.map(([how, what]) => `<tr><th>${t(how)}</th><td>${t(what)}</td></tr>`).join("")}</table>
    </section>`).join("");
  panel.innerHTML = `
    <header>
      <span><i class="fas fa-circle-question"></i> ${t("IB.Help.Title")}</span>
      <button type="button" class="ib-help-close" aria-label="${t("IB.Common.Close")}"><i class="fas fa-times"></i></button>
    </header>
    <div class="ib-help-body">${sections}</div>`;
  document.body.appendChild(panel);

  const onDown = (e) => { if (!panel.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const timer = setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);
  function close() {
    clearTimeout(timer);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    panel.remove();
  }
  panel._ibClose = close;
  panel.querySelector(".ib-help-close").addEventListener("click", close);
  return panel;
}

export function toggleHelp() {
  if (isHelpOpen()) closeHelp();
  else openHelp();
  return true;
}

/** The first time this user enters board mode, say where the help is. */
export function maybeShowHelpHint() {
  try {
    if (game.settings.get(MODULE_ID, "helpHintShown")) return;
    game.settings.set(MODULE_ID, "helpHintShown", true);
  } catch { return; }
  ui.notifications?.info(t("IB.Help.Hint"));
}
