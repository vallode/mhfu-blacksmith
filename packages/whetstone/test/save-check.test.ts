import assert from "node:assert/strict";
import { test } from "node:test";
import { jalTo } from "../src/patches/mips.js";
import { STAMPED_WORDS, findSaveCheck, saveCheckObjects } from "../src/patches/save-check.js";
import { SAVE, VADDR, bootBlob, elfWith } from "./game.js";

const STAMPED = 0x088c0554;
const CALL = 0x088bc37c;
const DIALOGS = 0x09500000;
const FILE = 0x09200000;
const SLOT_BYTES = 0x6b100;

/** An EBOOT with the check and its call (EU's words and addresses). */
function eboot(edit: (words: Map<number, number>) => void = () => {}): Buffer {
  const words = new Map<number, number>();
  STAMPED_WORDS.forEach((w, k) => words.set(STAMPED + k * 4, w));
  words.set(CALL, jalTo(STAMPED));
  edit(words);
  return elfWith(words, { size: 0xc0000, paddr: VADDR });
}

test("save check: the finder takes the check's one call, and says why not", () => {
  assert.deepEqual(findSaveCheck(eboot()), { call: CALL, target: STAMPED });
  assert.equal(findSaveCheck(Buffer.alloc(0x40)), "the EBOOT isn't an ELF");
  assert.equal(
    findSaveCheck(eboot((w) => w.set(STAMPED + 8, 0x8c850988))),
    "this game's check of the save file doesn't match",
  );
  const save = "this game's save doesn't match";
  assert.equal(findSaveCheck(eboot((w) => w.delete(CALL))), save);
  assert.equal(findSaveCheck(eboot((w) => w.set(CALL + 0x40, jalTo(STAMPED)))), save);
});

interface Scene {
  /** The file's stamp; the game kept [7, 8]. */
  stamp?: [number, number];
  slot?: number;
  /** The hunter in the file's slot 1, and whether the slot is marked as used. */
  kept?: string;
  used?: number;
  playing?: string;
  file?: number;
  /** The last byte of the ID of the hunter in the slot; the one playing has 8. */
  id?: number;
  /** Whether the ID differs in its first byte instead. */
  console?: number;
}

/** Shared flags: the file's, the save's, and both. */
const FILE_FLAGS = [0x1, 0x20, 0x0, 0x80000000, 0x1000000];
const SAVE_FLAGS = [0x2, 0x20, 0x4, 0x1, 0x0];
const BOTH_FLAGS = [0x3, 0x20, 0x4, 0x80000001, 0x1000000];

/** What the save is told of the file, with the blob in and the game's own check run, and the flags after. */
function run({
  stamp = [1, 2],
  slot = 1,
  kept = "Hunter",
  used = 1,
  playing = "Hunter",
  file = FILE,
  id = 8,
  console: made = 1,
}: Scene = {}) {
  const found = findSaveCheck(eboot());
  assert.ok(typeof found !== "string");
  const g = bootBlob({
    objects: saveCheckObjects(),
    externs: { rf_save_stamped: found.target },
    hooks: { calls: [found] },
  });
  const { cpu } = g;
  cpu.native.set(STAMPED, (c) => {
    assert.equal(c.reg[4]! >>> 0, DIALOGS, "the game's check gets its object");
    return stamp[0] === 7 && stamp[1] === 8 ? 1 : 0;
  });
  const name = (at: number, text: string) => {
    for (let k = 0; k < 9; k++) cpu.setU16(at + k * 2, text.charCodeAt(k) || 0);
  };
  cpu.setU32(DIALOGS + 0x94c, file);
  cpu.setU32(DIALOGS + 0x97c, slot);
  for (let k = 0; k < 3; k++) cpu.setU8(FILE + 0x1000 + k * SLOT_BYTES + 0x12, 0);
  name(FILE + 0x1000 + SLOT_BYTES, kept);
  cpu.setU8(FILE + 0x1000 + SLOT_BYTES + 0x12, used);
  name(SAVE + 0x4a0, playing);
  for (let k = 0; k < 8; k++) {
    const byte = k === 0 ? made : k === 7 ? id : k + 1;
    cpu.setU8(FILE + 0x1000 + SLOT_BYTES + 0x67500 + k, byte);
    cpu.setU8(SAVE + 0x679a0 + k, k + 1);
  }
  FILE_FLAGS.forEach((w, k) => cpu.setU32(FILE + 0x10 + k * 4, w));
  SAVE_FLAGS.forEach((w, k) => cpu.setU32(SAVE + 0x6ade8 + k * 4, w));
  g.init();
  const result = cpu.call(g.hooks!.calls[0]!, [DIALOGS]) >>> 0;
  const flags = SAVE_FLAGS.map((_, k) => cpu.u32(SAVE + 0x6ade8 + k * 4) >>> 0);
  return { result, flags };
}
const check = (scene?: Scene) => run(scene).result;

test("save check: a file as the game left it passes, whoever is in it", () => {
  assert.equal(check({ stamp: [7, 8] }), 1);
  assert.equal(check({ stamp: [7, 8], kept: "Other" }), 1);
});

test("save check: a changed file passes with the same hunter in the slot", () => {
  assert.equal(check(), 1);
  assert.equal(check({ kept: "NineChars", playing: "NineChars" }), 1, "a name with no end");
});

test("save check: a changed file is refused without that hunter in the slot", () => {
  assert.equal(check({ kept: "Other" }), 0);
  assert.equal(check({ kept: "Hunter2" }), 0, "a longer name");
  assert.equal(check({ kept: "Hunt" }), 0, "a shorter one");
  assert.equal(check({ kept: "", playing: "" }), 0, "no name");
  assert.equal(check({ used: 0 }), 0, "an empty slot");
  assert.equal(check({ slot: 0 }), 0, "another slot");
});

test("save check: refused with no slot or no file", () => {
  assert.equal(check({ slot: -1 }), 0);
  assert.equal(check({ slot: 3 }), 0);
  assert.equal(check({ file: 0 }), 0);
});

test("save check: another hunter of the same name isn't replaced", () => {
  assert.equal(check({ id: 9 }), 0);
  assert.equal(check({ console: 2 }), 0);
});

test("save check: the flags the hunters share are kept from a changed file only", () => {
  assert.deepEqual(run().flags, BOTH_FLAGS);
  assert.deepEqual(run({ stamp: [7, 8] }).flags, SAVE_FLAGS, "the game's own file");
  assert.deepEqual(run({ kept: "Other" }).flags, SAVE_FLAGS, "a save refused");
});
