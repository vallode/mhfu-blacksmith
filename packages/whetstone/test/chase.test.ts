import assert from "node:assert/strict";
import { test } from "node:test";
import { locateMonsterChunks } from "mhfu-extract/src/monsters/hitzones.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { findChase, findHold, HOLD_PATCH, HOLD_WORDS, patchHold } from "../src/patches/chase.js";
import { findPadSites } from "../src/patches/game-hooks.js";
import { overlayWith } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const BASE = 0x09a4f000;
const HOLD = BASE + 0x1000;
const MONSTER = 0x09d00000;
/** Out of the hold, where its first branch goes, and the loop's first call. */
const OUT = HOLD + 0x2c + 0x84;
const HELD = HOLD + 5 * 4;
const JR_RA = 0x03e00008;

/** Whether the hold keeps a monster where it stands: the test runs on to its loop. */
function held(words: number[], aware: number, follows: number): boolean {
  const cpu = new Cpu();
  cpu.load(HOLD, words);
  cpu.load(HELD, [JR_RA, 0x24020001]); // the loop: v0 = 1
  cpu.load(OUT, [JR_RA, 0x24020000]); // out: v0 = 0
  cpu.setU8(MONSTER + 0x4b9, aware);
  cpu.setU8(MONSTER + 0x747, follows);
  cpu.reg[19] = MONSTER; // s3
  return cpu.call(HOLD, []) === 1;
}

test("the game's hold on an aware monster lets one that follows a hunter go", () => {
  const task = overlayWith(BASE, [[HOLD, [...HOLD_WORDS]]]);
  assert.equal(findHold(task), HOLD);
  const file = Buffer.from(task.ovl.reader.buf);
  patchHold(file, task, HOLD);
  const words = (buf: Buffer) =>
    Array.from({ length: 5 }, (_, k) => buf.readUInt32LE(HOLD - BASE + k * 4));
  const [game, patched] = [words(task.ovl.reader.buf), words(file)];
  assert.deepEqual(patched, [...HOLD_PATCH, HOLD_WORDS[4]], "four words, the loop's own kept");
  for (const [aware, follows, before, after] of [
    [1, 0, true, true],
    [1, 2, true, false],
    [1, 3, true, false],
    [0, 0, false, false],
    [0, 2, false, false],
    [0, 3, false, false],
    [2, 0, false, false],
    [0xff, 0, false, false],
    [0xff, 2, false, false],
  ] as const) {
    const why = `aware ${aware}, follows ${follows}`;
    assert.equal(held(game, aware, follows), before, `the game: ${why}`);
    assert.equal(held(patched, aware, follows), after, `patched: ${why}`);
  }
});

test("a hold that isn't there, is there twice or tests something else isn't patched", () => {
  assert.equal(typeof findHold(overlayWith(BASE)), "string");
  const twice = overlayWith(BASE, [
    [HOLD, [...HOLD_WORDS]],
    [HOLD + 0x400, [...HOLD_WORDS]],
  ]);
  assert.equal(typeof findHold(twice), "string");
  const other = [...HOLD_WORDS] as number[];
  other[0] = 0x926404b8;
  assert.equal(typeof findHold(overlayWith(BASE, [[HOLD, other]])), "string");
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(
    `${region}: monsters can follow, and the same species are called`,
    {
      skip: disc.skip,
    },
    async () => {
      const source = openDisc(disc.path);
      const game = await loadGame(source, new PatchableImage(source).iso);
      const pad = findPadSites(game.eboot!);
      assert.ok(typeof pad !== "string", String(pad));
      const found = findChase(game.eboot!, pad.segment, game.gameTask);
      assert.ok(typeof found !== "string", String(found));
      assert.equal(found.calls.length, 2);
      assert.ok(found.externs.rf_party_players && found.externs.rf_party_unit);
      const { ovl } = game.gameTask;
      const buf = ovl.reader.buf;
      const chunks = locateMonsterChunks(ovl)!;
      // The one set the blob calls (CALLS_DROMES): Diablos and Monoblos, the dromes, Blangonga, Bulldrome.
      const called = Array.from({ length: 90 }, (_, em) => em).filter(
        (em) => buf[chunks.offset + em * 0x1d0 + 0x152] === 4,
      );
      assert.deepEqual(called, [14, 26, 27, 28, 31, 43, 44, 51, 68, 77, 84]);
    },
  );
}
