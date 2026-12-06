import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { saveAnywhere } from "../src/patches/save-anywhere.js";
import { WHETSTONE_OPTIONS } from "../src/settings.js";

test("save anywhere: an option, on by default, with its blob's entry on the village menu's third page", () => {
  const option = WHETSTONE_OPTIONS.find((o) => o.key === "village.saveAnywhere");
  assert.equal(option?.default, true);
  assert.equal(saveAnywhere.on?.({ "village.saveAnywhere": false } as never), false);
  assert.equal(saveAnywhere.on?.({ "village.saveAnywhere": true } as never), true);
  const c = readFileSync(new URL("../blob/save-anywhere.c", import.meta.url), "utf8");
  assert.match(c, /rf_add_entry\(RF_MENU_VILLAGE/);
});
