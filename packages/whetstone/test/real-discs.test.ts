import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { realDisc } from "./real-discs.js";
import { tempDir } from "./temp.js";

test("realDisc takes the game's own disc, not a patched one beside it", () => {
  const dir = tempDir();
  for (const name of ["Game_FUC (Whetstone).iso", "Game_FUC.iso", "Game (Europe) randomfu.iso"])
    writeFileSync(path.join(dir, name), "");
  const { MHFU_DISC, MHFU_DISCS } = process.env;
  delete process.env.MHFU_DISC;
  process.env.MHFU_DISCS = dir;
  try {
    assert.equal(realDisc("FUC").path, path.join(dir, "Game_FUC.iso"));
    assert.ok(realDisc("EU").skip, "only a patched one: none");
  } finally {
    if (MHFU_DISC !== undefined) process.env.MHFU_DISC = MHFU_DISC;
    if (MHFU_DISCS === undefined) delete process.env.MHFU_DISCS;
    else process.env.MHFU_DISCS = MHFU_DISCS;
  }
});
