import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { PatchableImage } from "../src/disc/image.js";
import { Edits } from "../src/edits.js";
import { loadGame } from "../src/game/load.js";
import {
  CLIMB_DOWN,
  CLIMB_UP,
  climbReport,
  PLAIN,
  PLAIN_RATE,
  patchClimbSpeed,
  QUICK_DOWN,
  QUICK_RATE,
  QUICK_UP,
} from "../src/patches/climb.js";
import { floatBits, JR_RA, NOP } from "../src/patches/mips.js";
import { GAME_TASK } from "./game.js";
import { Cpu } from "./mips-cpu.js";
import { openDisc, realDisc } from "./real-discs.js";

const BASE = GAME_TASK;
const UP_AT = 0x400;
const DOWN_AT = 0x600;
const HUNTER = 0x09b00000;
/** The animator's rates (blob/game.h). */
const RATE_A = 0x94;
const RATE_B = 0xd4;

/** A synthetic `game_task` with each routine `up` and `down` times. */
function gameTask(up = 1, down = 1): Buffer {
  const buf = Buffer.alloc(0x1000);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(BASE, 0x08);
  buf.write("game_task.ovl", 0x20, "latin1");
  const put = (words: readonly number[], at: number) =>
    words.forEach((w, k) => buf.writeUInt32LE(w, at + k * 4));
  for (let c = 0; c < up; c++) put(CLIMB_UP, UP_AT + c * 0x100);
  for (let c = 0; c < down; c++) put(CLIMB_DOWN, DOWN_AT + c * 0x100);
  return buf;
}

function patched(file: Buffer): { out: Buffer; problem: string | null } {
  const out = Buffer.from(file);
  const edits = { overlay: () => out } as unknown as Edits;
  return { out, problem: patchClimbSpeed({ index: 0, ovl: parseOvl(file) }, edits) };
}

/**
 * Runs a routine's start (`words`, at `at` in `file`) up to its rates (it
 * returns after them), as the plain climb (`quick` 0) or the quick one (1):
 * the rates it stores.
 */
function rates(file: Buffer, at: number, words: readonly number[], quick: number) {
  const cpu = new Cpu();
  const code = BASE + at - 0x80;
  cpu.write(code, file.subarray(at, at + words.length * 4));
  cpu.load(code + words.length * 4, [JR_RA, NOP]);
  cpu.call(code, [HUNTER, quick]);
  return [cpu.u32(HUNTER + RATE_A), cpu.u32(HUNTER + RATE_B)];
}

/** Each routine and climb: the game's rate, then Whetstone's. */
const CASES = [
  { name: "up", at: UP_AT, words: CLIMB_UP, quick: 0, game: 1.6, whetstone: PLAIN },
  { name: "up, quick", at: UP_AT, words: CLIMB_UP, quick: 1, game: 2.5, whetstone: QUICK_UP },
  { name: "down", at: DOWN_AT, words: CLIMB_DOWN, quick: 0, game: 1.6, whetstone: PLAIN },
  {
    name: "down, quick",
    at: DOWN_AT,
    words: CLIMB_DOWN,
    quick: 1,
    game: 2.6,
    whetstone: QUICK_DOWN,
  },
];

const both = (value: number) => [floatBits(value), floatBits(value)];

test("climb: the game's rates, then Whetstone's, plain and quick, up and down", () => {
  const file = gameTask();
  const { out, problem } = patched(file);
  assert.equal(problem, null);
  for (const { name, at, words, quick, game, whetstone } of CASES) {
    assert.deepEqual(rates(file, at, words, quick), both(game), name);
    assert.deepEqual(rates(out, at, words, quick), both(whetstone), name);
  }

  // Only the rates' words change.
  const changed = (at: number, words: readonly number[]) =>
    words.flatMap((w, k) => (out.readUInt32LE(at + k * 4) === w ? [] : [k]));
  // Down's quick `ori` is written too, but stays: 5.2's low half is 2.6's (0x6666).
  for (const [at, words] of [
    [UP_AT, CLIMB_UP],
    [DOWN_AT, CLIMB_DOWN],
  ] as const) {
    assert.deepEqual(changed(at, words), [PLAIN_RATE, PLAIN_RATE + 1, QUICK_RATE]);
  }
  assert.equal(climbReport(problem).summary, "Faster climbing: on");
});

test("climb: nothing is patched where a routine isn't there once", () => {
  const cases: [string, Buffer, RegExp][] = [
    ["no climb up", gameTask(0, 1), /climb up doesn't match/],
    ["no climb down", gameTask(1, 0), /climb down doesn't match/],
    ["climb up twice", gameTask(2, 1), /climb up is there twice/],
    ["climb down twice", gameTask(1, 2), /climb down is there twice/],
  ];
  for (const [name, file, why] of cases) {
    const { out, problem } = patched(file);
    assert.match(problem ?? "", why, name);
    assert.ok(out.equals(file), name);
    assert.match(climbReport(problem).summary ?? "", /not applied/, name);
  }
  // A routine whose quick rate differs (another build) doesn't match either.
  const other = gameTask();
  other.writeUInt32LE(0x3c024030, UP_AT + QUICK_RATE * 4);
  assert.match(patched(other).problem ?? "", /climb up doesn't match/);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: climbing is found and patched`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const edits = new Edits(game);
    assert.equal(patchClimbSpeed(game.gameTask, edits), null);
  });
}
