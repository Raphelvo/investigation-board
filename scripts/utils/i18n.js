import { NOTE_TYPE_LABELS } from "../config.js";

/**
 * Translation helper. Every user-facing string goes through t("IB.…"), with the texts
 * in lang/en.json and lang/fr.json (listed in module.json "languages"). Foundry falls
 * back to English for a key missing in the current language.
 *
 * t("IB.…")                   → localized text
 * t("IB.…", { name: "X" })    → localized text with {name} replaced
 */
export function t(key, data) {
  const i18n = globalThis.game?.i18n;
  if (!i18n) return key;
  return data ? i18n.format(key, data) : i18n.localize(key);
}

/** Localized name of a note type ("Sticky Note", "Post-it"...), English as a fallback. */
export function noteTypeLabel(type) {
  const key = `IB.Type.${type}`;
  const text = t(key);
  return text === key ? (NOTE_TYPE_LABELS[type] ?? "") : text;
}
