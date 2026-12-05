import { MODULE_ID } from "../config.js";

/**
 * Built-in help: a panel listing every gesture and shortcut of the board.
 * Opened from the toolbar "?" button or Shift + H; closed with Escape, the ×,
 * or a click outside. A one-time hint points new users to it.
 */

export const HELP_SECTIONS = [
  ["Create", [
    ["Double-click an empty spot", "New sticky note there"],
    ["Right-click an empty spot", "Choose the kind of note to create there"],
    ["Toolbar buttons (left)", "Sticky, photo, index card, timeline, media, pin…"],
  ]],
  ["Notes", [
    ["Drag", "Move"],
    ["Double-click", "Look at the note up close"],
    ["Right-click", "Menu: edit, focus, stamp, send to back, hide…"],
    ["Alt + wheel", "Make bigger / smaller"],
    ["Alt + Shift + wheel", "Turn"],
  ]],
  ["Strings", [
    ["Click a pin, then another note's pin", "Pull a string between them"],
    ["Right-click a string", "Colour, text on tape, arrow, hypothesis, remove"],
    ["Shift + drag a pin", "Move the pin on its note"],
  ]],
  ["Focus", [
    ["F over a note", "Only this note and its neighbours stay visible (again: leave)"],
    ["Ctrl + wheel", "One more / one less rank of neighbours"],
    ["Esc", "Leave focus"],
  ]],
  ["Undo", [
    ["Ctrl + Z, or the ↶ button", "Undo your last change on this scene"],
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
      <h3>${title}</h3>
      <table>${rows.map(([how, what]) => `<tr><th>${how}</th><td>${what}</td></tr>`).join("")}</table>
    </section>`).join("");
  panel.innerHTML = `
    <header>
      <span><i class="fas fa-circle-question"></i> Investigation Board — how to</span>
      <button type="button" class="ib-help-close" aria-label="Close"><i class="fas fa-times"></i></button>
    </header>
    <div class="ib-help-body">${sections}</div>`;
  document.body.appendChild(panel);

  const onDown = (e) => { if (!panel.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const t = setTimeout(() => {
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
  }, 0);
  function close() {
    clearTimeout(t);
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
  ui.notifications?.info("Investigation Board: the ? button (or Shift + H) lists every gesture and shortcut.");
}
