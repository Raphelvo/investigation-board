import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { setLanguage } from "./foundry-mock.mjs";
import { boot, freshBoard, addNote } from "./helpers.mjs";

const root = new URL("..", import.meta.url).pathname;
const en = JSON.parse(readFileSync(join(root, "lang/en.json"), "utf8"));
const fr = JSON.parse(readFileSync(join(root, "lang/fr.json"), "utf8"));

function files(dir, ext) {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p, ext) : p.endsWith(ext) ? [p] : [];
  });
}

/** Every literal IB.* key in scripts and templates (dynamic prefixes like `IB.Type.${x}` are skipped). */
function usedKeys() {
  const keys = new Set();
  for (const f of [...files(join(root, "scripts"), ".js"), ...files(join(root, "templates"), ".html")]) {
    for (const m of readFileSync(f, "utf8").matchAll(/["'`](IB\.[A-Za-z0-9_.]+?)["'`]/g)) {
      if (!m[1].endsWith(".")) keys.add(m[1]);
    }
  }
  return keys;
}

after(() => setLanguage("en"));

test("every key used in scripts and templates exists in English and French", () => {
  const missingEn = [...usedKeys()].filter(k => !(k in en));
  const missingFr = [...usedKeys()].filter(k => !(k in fr));
  assert.deepEqual(missingEn, []);
  assert.deepEqual(missingFr, []);
});

test("English and French have the same keys and the same {placeholders}", () => {
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
  const ph = s => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
  const wrong = Object.keys(en).filter(k => ph(en[k]) !== ph(fr[k]));
  assert.deepEqual(wrong, []);
});

test("no French text was left in English by mistake (phrases differ)", () => {
  const same = Object.keys(en).filter(k => /[A-Za-z]+ [A-Za-z]+/.test(en[k].replace(/\{\w+\}/g, "")) && en[k] === fr[k]);
  assert.deepEqual(same, []);
});

test("module.json declares both languages", () => {
  const mod = JSON.parse(readFileSync(join(root, "module.json"), "utf8"));
  const langs = Object.fromEntries(mod.languages.map(l => [l.lang, l.path]));
  assert.equal(langs.en, "lang/en.json");
  assert.equal(langs.fr, "lang/fr.json");
});

test("in French, the board speaks French", async () => {
  await boot();
  freshBoard();
  setLanguage("fr");
  const { t, noteTypeLabel } = await import("../scripts/utils/i18n.js");
  assert.equal(t("IB.Menu.SendToBack"), "Mettre en arrière-plan");
  assert.equal(t("IB.Focus.Rank", { n: 2 }), "rang 2");
  assert.equal(noteTypeLabel("sticky"), "Post-it");
  assert.equal(t("IB.Undo.Undone", { what: t("IB.Undo.NewNote") }), "Annulé : nouvelle note");

  const { showCreateMenu } = await import("../scripts/canvas/quick-create.js");
  showCreateMenu(10, 10, { x: 100, y: 100 });
  const menu = document.body.textContent;
  assert.match(menu, /Créer ici/);
  assert.match(menu, /Post-it/);
  assert.match(menu, /Frise/);
  document.querySelectorAll("body > *").forEach(el => el.remove());

  addNote({ type: "sticky", x: 0, y: 0 });
  const { toggleHelp } = await import("../scripts/apps/board-help.js");
  toggleHelp();
  const help = document.getElementById("ib-board-help")?.textContent ?? "";
  assert.match(help, /mode d'emploi/);
  assert.match(help, /Rétablir/);
  toggleHelp();
});
