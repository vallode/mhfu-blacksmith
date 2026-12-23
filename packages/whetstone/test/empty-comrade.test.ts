import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import {
  emptyComrade,
  emptyComradeObjects,
  findEmptyComrade,
} from "../src/patches/empty-comrade.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { SAVE, VADDR, bootBlob, elfWith } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

// EU's addresses.
const START = 0x088753e4;
const FADE_CALL = START + 7 * 4;
const FILL_CALL = START + 19 * 4;
const FADE = 0x0884d790;
const FILL = 0x08873cc0;
const FADER = 0x089cc01c;
const TASK = 0x09a00000;
const ARG = 0x09b00000;
const REWARDS = SAVE + 0x390;
const S0 = 16;

/** The words from the Comrade's check to the phase 7 branch, EU's calls in them. */
const EU = [
  0x0e21cd22, 0x8c442c7c, 0x50400017, 0x24020007, 0x3c02089d, 0x8c44c01c, 0x24050010, 0x0e2135e4,
  0x00003021, 0x3c02089d, 0x0e208f7b, 0x8c44bbec, 0x3c0208a6, 0x0e21ce69, 0x8c442c7c, 0x3c0208a6,
  0x0e21ce83, 0x8c442c7c, 0x3c0208a6, 0x0e21cf30, 0x8c442c7c, 0x8e0200a0, 0x24420001, 0x10000427,
  0xae0200a0, 0x10000425, 0xae0200a0,
];
const words = EU.map((w, k) => (k === 7 ? jalTo(FADE) : k === 19 ? jalTo(FILL) : w));
const eboot = (at: readonly number[] = words) => elfWith([[START, at]], { size: 0x80000 });
const changed = (k: number, v: number) => words.map((w, n) => (n === k ? v : w));

test("empty comrade: the finder takes the fade's call and the second fill's", () => {
  assert.ok(START >= VADDR);
  const found = findEmptyComrade(eboot());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, { rf_comrade_fade: FADE });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target, c.site]),
    [
      [FADE_CALL, FADE, "rf_comrade_fade_site"],
      [FILL_CALL, FILL, "rf_comrade_fill_site"],
    ],
  );
});

test("empty comrade: the finder says why not", () => {
  const failed = "this EBOOT's quest results don't match";
  assert.equal(findEmptyComrade(Buffer.alloc(0x40)), "the EBOOT isn't an ELF");
  assert.equal(findEmptyComrade(elfWith([])), failed);
  // The phase with no Comrade, the fade's frames and direction, and the phase's offset and step.
  for (const [k, v] of [
    [3, 0x24020008],
    [6, 0x24050020],
    [8, 0x24060001],
    [21, 0x8e0200a4],
    [22, 0x24420002],
    [24, 0xae0200a4],
  ] as const) {
    assert.equal(findEmptyComrade(eboot(changed(k, v))), failed, `word ${k}`);
  }
});

test("empty comrade: on with its option", () => {
  const on = (v: boolean) => emptyComrade.on?.({ "rewards.skipEmptyComrade": v } as never);
  assert.equal(on(true), true);
  assert.equal(on(false), false);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the quest results' calls are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findEmptyComrade(game.eboot);
    assert.ok(typeof found !== "string", String(found));
  });
}

/** The two calls in a CPU, the fill putting an item in `slot` if given. */
function results(slot?: number) {
  const found = findEmptyComrade(eboot());
  assert.ok(typeof found !== "string");
  const g = bootBlob({
    objects: emptyComradeObjects(),
    externs: {
      ...found.externs,
      rf_comrade_fade_site: FIRST_CALL_SITE,
      rf_comrade_fill_site: FIRST_CALL_SITE + 1,
    },
    hooks: { calls: found.calls },
  });
  const { cpu } = g;
  g.init();
  const fades: number[][] = [];
  const fills: number[] = [];
  cpu.native.set(FADE, () => {
    fades.push([g.arg(0), g.arg(1), g.arg(2)]);
    return 0;
  });
  cpu.native.set(FILL, () => {
    fills.push(g.arg(0));
    if (slot !== undefined) cpu.setU16(REWARDS + slot * 4, 1);
    return 0;
  });
  cpu.setU32(TASK + 0xa0, 5);
  cpu.reg[S0] = TASK;
  cpu.call(g.hooks!.calls[0]!, [FADER, 16, 0]);
  assert.deepEqual(fades, [], "the fade waits for the items");
  cpu.reg[S0] = TASK;
  cpu.call(g.hooks!.calls[1]!, [ARG]);
  assert.deepEqual(fills, [ARG]);
  return { fades, phase: cpu.u32(TASK + 0xa0) };
}

test("empty comrade: with nothing the screen is skipped, without a fade in", () => {
  // The game adds 1 to this, going to phase 7.
  assert.deepEqual(results(), { fades: [], phase: 6 });
  // The quest rewards' slots, past the Comrade's, don't count.
  assert.deepEqual(results(16), { fades: [], phase: 6 });
});

test("empty comrade: with an item the screen fades in as the game's", () => {
  for (const slot of [0, 8, 15]) {
    assert.deepEqual(results(slot), { fades: [[FADER, 16, 0]], phase: 5 }, `slot ${slot}`);
  }
});
