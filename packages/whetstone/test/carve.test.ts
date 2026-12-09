import assert from "node:assert/strict";
import { test } from "node:test";
import { CARVE_WITHIN, findCarveTest } from "../src/patches/carve.js";
import { USE_AT_SPOT_SIGNATURE } from "../src/patches/perks-kits.js";
import { overlayOf } from "./game.js";

const BASE = 0x09a00000;
const SPOT = 0x100;
const CARVE_KIND = 0x0886cf78;
const jal = (to: number) => (0x0c000000 | ((to >>> 2) & 0x3ffffff)) >>> 0;
/** EU's test: `lui $v0, 0x08a6; lw $a0, 0x2c7c($v0); jal carve_kind; move $a1, $s2; andi $a0, $v0, 0xffff`. */
const TEST = [0x3c0208a6, 0x8c442c7c, jal(CARVE_KIND), 0x02402821, 0x3044ffff];

/** A made-up game_task with use_at_spot at SPOT and `words` at SPOT + each offset. */
function find(places: Record<number, readonly number[]>, { spot = true, size = 0x1000 } = {}) {
  const game = Buffer.alloc(size);
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => game.writeUInt32LE(w >>> 0, at + k * 4));
  if (spot) put(SPOT, USE_AT_SPOT_SIGNATURE);
  for (const [offset, words] of Object.entries(places)) put(SPOT + Number(offset), words);
  return findCarveTest(overlayOf(game, BASE));
}

test("the carve test is found in use_at_spot, with its function and global", () => {
  assert.deepEqual(find({ 0x54c: TEST }), {
    rf_carve_kind: CARVE_KIND,
    rf_carve_spots: 0x08a62c7c,
  });
  // A negative `lw` offset borrows from the `lui`.
  const borrowed = [0x3c0208a6, 0x8c44fff0, ...TEST.slice(2)];
  assert.deepEqual(find({ 0x60: borrowed }), {
    rf_carve_kind: CARVE_KIND,
    rf_carve_spots: 0x08a5fff0,
  });
  // The last place it fits in the window.
  assert.notEqual(typeof find({ [CARVE_WITHIN - 20]: TEST }), "string");
});

test("without use_at_spot or one carve test in it, why not", () => {
  assert.match(String(find({ 0x54c: TEST }, { spot: false })), /gathering point code/);
  assert.match(String(find({})), /carve test/, "none");
  assert.match(String(find({ 0x54c: TEST, 0x600: TEST })), /carve test/, "two");
  assert.match(String(find({ [CARVE_WITHIN - 16]: TEST })), /carve test/, "past the window");
  assert.match(
    String(find({ 0x54c: TEST.slice(0, 4) }, { size: SPOT + 0x54c + 16 })),
    /carve test/,
    "cut off by the end of the overlay",
  );
  for (const [k, wrong] of [
    [0, 0x3c0308a6], // lui $v1
    [1, 0x8c452c7c], // lw $a1
    [2, 0x08000000], // j, not jal
    [3, 0x02202821], // move $a1, $s1
    [4, 0x3044fffe], // another mask
  ] as const) {
    const words = [...TEST];
    words[k] = wrong;
    assert.match(String(find({ 0x54c: words })), /carve test/, `word ${k}`);
  }
});
