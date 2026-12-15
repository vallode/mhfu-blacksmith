/** Dry's hooks on the user's discs: `findDryHooks` (pact.ts), the red bar's refill among them. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { codeSegment } from "../src/patches/mips.js";
import { DRY_REFILL_RETURNS, findDryHooks } from "../src/patches/pact.js";
import { memorySource } from "./fixtures.js";
import { type Region, realDisc } from "./real-discs.js";

/** Where the red bar's two refill calls of add_health return to, per disc. */
const REFILL: Record<Region, [number, number]> = {
  EU: [0x09a69ad4, 0x09a69aec],
  US: [0x09a69bd4, 0x09a69bec],
  JP: [0x09a64dd4, 0x09a64dec],
  FUC: [0x09a64dd4, 0x09a64dec],
};

for (const name of Object.keys(REFILL) as Region[]) {
  const disc = realDisc(name);
  test(
    `${name}: Dry's hooks are found, with the red bar's refill`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(memorySource(readFileSync(disc.path)));
      const game = await loadGame(source, new PatchableImage(source).iso);
      const found = findDryHooks(game.eboot!, codeSegment(game.eboot!)!, game.gameTask);
      assert.notEqual(typeof found, "string", String(found));
      const { externs } = found as Exclude<typeof found, string>;
      assert.deepEqual([externs.rf_pact_refill, externs.rf_pact_refill_more], REFILL[name]);
      // Without the refill, Dry isn't offered: it would leave the red bar for good.
      const { reader, loadBase } = game.gameTask.ovl;
      const start = REFILL[name][0] - DRY_REFILL_RETURNS[0] - loadBase;
      reader.buf.writeUInt32LE(0xffffffff, start);
      assert.equal(
        findDryHooks(game.eboot!, codeSegment(game.eboot!)!, game.gameTask),
        "this game's red health code doesn't match",
      );
    },
  );
}
