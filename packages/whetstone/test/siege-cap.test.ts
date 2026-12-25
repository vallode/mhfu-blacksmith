import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import type { Edits } from "../src/edits.js";
import { loadGame, type LoadedOverlay } from "../src/game/load.js";
import { CAP, CAP_STEP, patchSiegeCap, siegeCapReport } from "../src/patches/siege-cap.js";
import { overlayWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

const BASE = 0x09a5f200;
const LAO = 0x09a60000;
const caps = (...at: number[]) =>
  overlayWith(
    BASE,
    at.map((a): [number, number[]] => [a, [...CAP]]),
  );

function patched(gameTask: LoadedOverlay) {
  const file = gameTask.ovl.reader.buf;
  const out = Buffer.from(file);
  let edited = false;
  const edits = { overlay: () => ((edited = true), out) } as unknown as Edits;
  const result = patchSiegeCap(gameTask, edits);
  const changed: number[] = [];
  for (let at = 0; at + 4 <= file.length; at += 4) {
    if (out.readUInt32LE(at) !== file.readUInt32LE(at)) changed.push(gameTask.ovl.loadBase + at);
  }
  return { result, out, changed, edited };
}

test("siege cap: both checks go, the load and the store stay", () => {
  const { result, out } = patched(caps(LAO, LAO + CAP_STEP));
  assert.deepEqual(result, [LAO, LAO + CAP_STEP]);
  for (const at of [LAO, LAO + CAP_STEP]) {
    const words = CAP.map((_, k) => out.readUInt32LE(at - BASE + k * 4));
    assert.deepEqual(words, [CAP[0], 0, 0, 0, 0, CAP[5]]);
  }
  assert.equal(siegeCapReport(result).summary, "Siege monsters can be slain anywhere");
});

test("siege cap: none, one, three, or two at another distance are left alone", () => {
  for (const at of [
    [],
    [LAO],
    [LAO, LAO + CAP_STEP, LAO + CAP_STEP * 2],
    [LAO, LAO + CAP_STEP + 4],
  ]) {
    const { result, edited } = patched(caps(...at));
    assert.equal(result, "game_task's code for it doesn't match");
    assert.equal(edited, false);
    assert.match(siegeCapReport(result).summary ?? "", /not applied/);
  }
});

/** Each disc's two `slti`s. */
const ON_DISC = {
  EU: [0x09ac7e78, 0x09ac7ef4],
  US: [0x09ac7f78, 0x09ac7ff4],
  JP: [0x09ac3148, 0x09ac31c4],
  FUC: [0x09ac3148, 0x09ac31c4],
} as const;
for (const [region, at] of Object.entries(ON_DISC)) {
  const disc = realDisc(region as keyof typeof ON_DISC);
  test(`${region}: the siege monsters' caps are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const { gameTask } = await loadGame(source, new PatchableImage(source).iso);
    const { result, changed } = patched(gameTask);
    assert.deepEqual(
      result,
      at.map((a) => a - 4),
    );
    // Both `nop`s in the middle were 0 already.
    assert.deepEqual(
      changed,
      at.flatMap((a) => [a, a + 4, a + 12]),
    );
  });
}
