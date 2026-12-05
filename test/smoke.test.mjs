import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { hookHandlers } from "./foundry-mock.mjs";
import { MODULE_ID } from "./helpers.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts");
const walk = (d) => readdirSync(d).flatMap((f) => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : f.endsWith(".js") ? [p] : [];
});

test("every script imports without error", async () => {
  for (const file of walk(root)) {
    await assert.doesNotReject(import(file), `failed to import ${file}`);
  }
});

test("Foundry lifecycle hooks run: init, setup, ready, canvasReady", async () => {
  await import("../scripts/main.js");
  for (const hook of ["init", "setup", "ready", "canvasReady"]) {
    assert.ok(hookHandlers.has(hook), `no ${hook} handler`);
    await assert.doesNotReject(Hooks.callAll(hook), `${hook} hook threw`);
  }
});

test("fork settings are registered with their defaults", () => {
  const expected = { autoFitText: true, growNotesToFit: true, askYarnColor: true };
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(game.settings.settings.has(`${MODULE_ID}.${key}`), `${key} not registered`);
    assert.equal(game.settings.get(MODULE_ID, key), value, `${key} default`);
  }
  assert.equal(game.settings.settings.get(`${MODULE_ID}.askYarnColor`).scope, "client");
});
