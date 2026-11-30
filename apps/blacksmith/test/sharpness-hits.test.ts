import { test } from "node:test";
import assert from "node:assert/strict";
import { readData } from "game-data";
import { DATA_DIR, GAME } from "../src/lib/paths";
import { sharpnessHits } from "../src/lib/sharpness-hits";

test("hits per colour are the bar's widths × 10", () => {
  assert.deepEqual(sharpnessHits([3, 7, 4, 16, 7, 5, 3]), [30, 70, 40, 160, 70, 50, 30]);
  assert.deepEqual(sharpnessHits(undefined), []);
});

const BLADEMASTER = [
  "great-sword",
  "long-sword",
  "sword-and-shield",
  "dual-blades",
  "hammer",
  "hunting-horn",
  "lance",
  "gunlance",
];

test("a bar is a multiple of 50 points, 450 at most, as in the game", () => {
  for (const type of BLADEMASTER) {
    const { weapons } = readData<{
      weapons: { id: number; sharpness?: number[]; sharpness_plus?: number[] }[];
    }>(DATA_DIR, GAME, "weapons", `${type}.json`);
    for (const w of weapons) {
      for (const bar of [w.sharpness, w.sharpness_plus]) {
        if (!bar) continue;
        const total = sharpnessHits(bar).reduce((a, b) => a + b, 0);
        assert.ok(total <= 450 && total % 50 === 0, `${type} ${w.id}: ${total}`);
      }
    }
  }
});
