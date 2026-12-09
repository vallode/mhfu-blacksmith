import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { perksObjects } from "../src/patches/perks.js";
import { prepareStun, STUN_TESTS } from "../src/patches/perks-stun.js";
import { Cpu } from "./mips-cpu.js";
import { PERKS_OFF } from "./perks-externs.js";

const BASE = 0x09a5f200;
/** `lh $reg, 0x440($s1)` and `slti $reg, $reg, imm`. */
const lh = (reg: number, offset = 0x440) => (0x86200000 | (reg << 16) | offset) >>> 0;
const slti = (reg: number, imm = 50) => (0x28000000 | (reg << 21) | (reg << 16) | imm) >>> 0;
/** `bnezl $v1, +offset`. */
const bnezl = (offset: number) => (0x54600000 | offset) >>> 0;

/** An overlay with `code` at word 0, then blocks of nothing between the tests. */
function overlay(blocks: number[][]): { task: LoadedOverlay; starts: number[] } {
  const words: number[] = [];
  const starts: number[] = [];
  for (const block of blocks) {
    starts.push(words.length);
    words.push(...block, 0, 0, 0, 0);
  }
  const buf = Buffer.alloc(words.length * 4);
  words.forEach((w, i) => buf.writeUInt32LE(w, i * 4));
  const task = { ovl: { loadBase: BASE, reader: { buf } } } as unknown as LoadedOverlay;
  return { task, starts };
}

const plain = [lh(2), slti(2)];
const gap = [lh(3), 0x24020001, slti(3)];
/** The load in a branch-likely's delay slot, the branch landing a word before the test. */
const likely = [bnezl(3), lh(4), 0, 0, 0x24030001, slti(4)];

test("prepareStun lists every test of the stun gauge against 50", () => {
  const blocks = [gap, likely, ...Array.from({ length: STUN_TESTS - 2 }, () => plain)];
  const { task, starts } = overlay([
    ...blocks,
    [lh(2, 0x394), slti(2)], // another field
    [lh(2), slti(2, 0x31)], // another number
    [lh(2), slti(3)], // another register
  ]);
  const found = prepareStun(task);
  assert.ok(typeof found !== "string", String(found));
  const table = found.data.rf_perks_stun_tests!;
  const listed = Array.from({ length: table.length / 4 }, (_, i) => table.readUInt32LE(i * 4));
  const want = blocks.map((block, i) => BASE + (starts[i]! + block.length - 1) * 4);
  assert.deepEqual(listed, [...want, 0]);
});

test("prepareStun refuses a game with another number of tests", () => {
  for (const count of [0, STUN_TESTS - 1, STUN_TESTS + 1]) {
    const { task } = overlay(Array.from({ length: count }, () => plain));
    assert.equal(typeof prepareStun(task), "string");
  }
});

const BLOB = 0x09d65500;
const SAVE = 0x09999c60;
const HUD = 0x09bff000;
const CACHE = 0x0890e070;
const TEST = 0x09a6c4f0;
const OTHER = 0x09a6b77c;
/** `struct rf_save_data`'s stun_perks (`blob/rf.h`). */
const OWNED = SAVE + 0x666e0 + 3027;

test("the blob writes the owned perks' threshold into the game's tests", () => {
  const table = Buffer.alloc(12);
  table.writeUInt32LE(TEST, 0);
  table.writeUInt32LE(OTHER, 4);
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...perksObjects()],
    BLOB,
    {
      ...PERKS_OFF,
      sceKernelDcacheWritebackAll: CACHE,
      sceKernelIcacheInvalidateAll: CACHE,
      rf_perks_site: 0xffffffff,
      rf_chat_talk: 0x09a95b70,
      rf_town_hud: 0x089cbbec,
      rf_show_message: 0x0883095c,
      rf_pad: 0,
      rf_printer: 0x08a631a8,
      rf_print: 0x088920a8,
      rf_window: 0x0882fc50,
      rf_fill: 0x0882d8dc,
      rf_item_icon: 0x0882e2c0,
      rf_sound: 0x08883988,
      rf_sound_object: 0x08a62d8c,
      rf_reward_confirm: 0x4000,
      rf_perks_board: 0,
    },
    undefined,
    { rf_perks_stun_tests: table },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  cpu.native.set(CACHE, () => 0);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  cpu.setU32(TEST, slti(2));
  cpu.setU32(OTHER, 0x24020001); // not a test: another overlay's code
  const frame = (owned: number) => {
    cpu.setU8(OWNED, owned);
    cpu.call(blob.symbols.get("rf_hook0")!, [HUD]);
    assert.equal(cpu.u32(OTHER), 0x24020001);
    return cpu.u32(TEST) >>> 0;
  };
  assert.equal(frame(0), slti(2, 50));
  assert.equal(frame(1), slti(2, 60));
  assert.equal(frame(3), slti(2, 75));
  assert.equal(frame(0), slti(2, 50), "another save gets the game's back");
});
