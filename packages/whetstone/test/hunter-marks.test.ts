import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OverlaySource, PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findIconCall } from "../src/patches/hunter-marks.js";
import { memorySource } from "./fixtures.js";
import { realDisc, type Region } from "./real-discs.js";

/** The weapon icon's call and `cap` on each disc (`blob/hunter-marks.c`). */
const EXPECTED: Record<Region, { call: number; cap: number }> = {
  EU: { call: 0x088357c8, cap: 0x0882a9dc },
  US: { call: 0x088357c8, cap: 0x0882a9dc },
  JP: { call: 0x088357f0, cap: 0x0882b078 },
  FUC: { call: 0x088357f0, cap: 0x0882b078 },
};

for (const region of Object.keys(EXPECTED) as Region[]) {
  const disc = realDisc(region);
  test(
    `the name tags' weapon icon call is found on the ${region} disc`,
    { skip: disc.skip },
    async () => {
      const source = new OverlaySource(memorySource(readFileSync(disc.path)));
      const game = await loadGame(source, new PatchableImage(source).iso);
      assert.deepEqual(findIconCall(game), EXPECTED[region]);
    },
  );
}
