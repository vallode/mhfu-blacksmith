import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edits } from "../src/edits.js";
import {
  CARD_BYTES,
  CARD_SUMMARIES,
  CARD_SUMMARY_BYTES,
  CARD_TABLE,
  CARDS,
  COMPACT_WORDS,
  GAME_CARDS,
  KEPT_CARDS,
  SAVE_DATA,
  SAVE_MORE,
  SPARE_CARDS,
  WEAPON_HISTORY,
  GuildCardSpace,
  addCaveRoom,
  assembleCompaction,
  findCardBounds,
} from "../src/patches/guild-card-space.js";
import { SAVE } from "./game.js";
import { Cpu } from "./mips-cpu.js";

const CODE = 0x08901a60;
const SAVE_POINTER = 0x089cc438;

function machine(kept = KEPT_CARDS) {
  const cpu = new Cpu();
  const code = assembleCompaction(CODE, SAVE_POINTER, kept);
  cpu.load(CODE, code);
  cpu.setU32(SAVE_POINTER, SAVE);
  return { cpu, code };
}

const card = (slot: number) => SAVE + CARDS + slot * CARD_BYTES;
const summary = (slot: number) => SAVE + CARD_SUMMARIES + slot * CARD_SUMMARY_BYTES;
const table = (slot: number) => SAVE + CARD_TABLE + slot * 4;

test("the compaction frees most of the game's 351 words", () => {
  const { code } = machine();
  assert.ok(code.length <= 80, `${code.length} words`);
  assert.ok(COMPACT_WORDS - code.length >= 270);
});

for (const kept of [10, KEPT_CARDS]) {
  test(`compaction packs used cards, summaries and table entries into the first ${kept} slots`, () => {
    const { cpu } = machine(kept);
    const used = kept === 10 ? [1, 4, 5, 9] : [0, 1, 4, 40, KEPT_CARDS - 1];
    for (const slot of used) {
      cpu.fill(card(slot), CARD_BYTES, slot + 1);
      cpu.fill(summary(slot), CARD_SUMMARY_BYTES, slot + 101);
      cpu.setU32(table(slot), 0x1000 + slot);
    }
    // The slots past the kept ones (Whetstone's save data) must not be touched.
    const freed = SAVE + CARDS + kept * CARD_BYTES;
    cpu.fill(freed, (GAME_CARDS - kept) * CARD_BYTES, 0xab);

    cpu.call(CODE);

    used.forEach((slot, k) => {
      assert.deepEqual(cpu.bytes(card(k), CARD_BYTES), Buffer.alloc(CARD_BYTES, slot + 1));
      assert.deepEqual(
        cpu.bytes(summary(k), CARD_SUMMARY_BYTES),
        Buffer.alloc(CARD_SUMMARY_BYTES, slot + 101),
      );
      assert.equal(cpu.u32(table(k)), 0x1000 + slot);
    });
    for (let k = used.length; k < kept; k++) {
      assert.equal(cpu.u16(card(k)), 0, `slot ${k} is empty`);
      assert.deepEqual(cpu.bytes(summary(k), CARD_SUMMARY_BYTES), Buffer.alloc(CARD_SUMMARY_BYTES));
      assert.equal(cpu.u32(table(k)), 0);
    }
    assert.deepEqual(
      cpu.bytes(freed, (GAME_CARDS - kept) * CARD_BYTES),
      Buffer.alloc((GAME_CARDS - kept) * CARD_BYTES, 0xab),
    );
  });
}

test("compaction with every kept slot full or empty changes nothing", () => {
  for (const full of [true, false]) {
    const { cpu } = machine();
    if (full) for (let k = 0; k < KEPT_CARDS; k++) cpu.fill(card(k), CARD_BYTES, k + 1);
    const before = cpu.bytes(SAVE + CARDS, KEPT_CARDS * CARD_BYTES);
    cpu.call(CODE);
    assert.deepEqual(cpu.bytes(SAVE + CARDS, KEPT_CARDS * CARD_BYTES), before);
  }
});

test("card loops are found by their bound and stride", () => {
  const code = Buffer.alloc(64);
  const put = (at: number, w: number) => code.writeUInt32LE(w >>> 0, at);
  put(8, 0x2a020060); // slti v0, s0, 96
  put(12, 0x1440fef3);
  put(16, 0x26731078); // addiu s3, s3, 4216
  put(32, 0x2e220060); // sltiu v0, s1, 96
  put(36, 0x26101078); // addiu s0, s0, 4216
  put(48, 0x2a020060);
  put(52, 0x24761078); // addiu s6, v1, 4216: not a step
  assert.deepEqual(findCardBounds(code), [8, 32]);
  assert.deepEqual(findCardBounds(code, 0, 16), [32]);
});

test("the cave is handed out in order, and never twice", () => {
  const eboot = Buffer.alloc(0x2000);
  const edits = { eboot: () => eboot, caveRooms: [] } as unknown as Edits;
  const segment = { offset: 0x100, vaddr: CODE - 0x100, size: 0x1f00 };
  const caveStart = CODE + 75 * 4;
  const caveEnd = CODE + COMPACT_WORDS * 4;
  const space = new GuildCardSpace(SAVE, caveStart, caveEnd, segment, edits);

  const first = space.allocateCave(10);
  const second = space.allocateCave(20);
  assert.equal(first, caveStart);
  assert.equal(second, caveStart + 40);
  assert.throws(() => space.allocateCave(COMPACT_WORDS));
  space.writeCave(second, [0x12345678]);
  assert.equal(eboot.readUInt32LE(0x100 + (second - (CODE - 0x100))), 0x12345678);
  assert.throws(() => space.writeCave(caveEnd, [0]));
});

test("a freed room takes what the cave can't, first fit, and is written like the cave", () => {
  const eboot = Buffer.alloc(0x4000);
  const edits = { eboot: () => eboot, caveRooms: [] } as unknown as Edits;
  const segment = { offset: 0x100, vaddr: CODE - 0x100, size: 0x3f00 };
  const caveStart = CODE + 75 * 4;
  const caveEnd = CODE + COMPACT_WORDS * 4;
  const space = new GuildCardSpace(SAVE, caveStart, caveEnd, segment, edits);
  const caveWords = COMPACT_WORDS - 75;
  assert.equal(space.freeCaveWords, caveWords);
  assert.throws(() => addCaveRoom(edits, CODE + 0x1002, CODE + 0x1100));
  assert.throws(() => addCaveRoom(edits, CODE + 0x1100, CODE + 0x1100));
  const small = CODE + 0x1000;
  const big = CODE + 0x2000;
  addCaveRoom(edits, small, small + 50 * 4);
  addCaveRoom(edits, big, big + 400 * 4);
  assert.equal(space.freeCaveWords, 400, "the most one allocation can take");

  assert.equal(space.allocateCave(10), caveStart, "the cave first");
  assert.equal(space.allocateCave(caveWords - 10), caveStart + 40);
  assert.equal(space.allocateCave(40), small, "then the first room it fits in");
  assert.equal(space.allocateCave(20), big, "past one too full");
  assert.equal(space.allocateCave(10), small + 160);
  assert.throws(() => space.allocateCave(381));
  assert.deepEqual(
    edits.caveRooms.map((r) => (r.next - r.from) / 4),
    [50, 20],
  );
  assert.equal(space.freeCaveWords, 380);

  space.writeCave(big + 4, [0x12345678]);
  assert.equal(eboot.readUInt32LE(0x100 + (big + 4 - (CODE - 0x100))), 0x12345678);
  assert.throws(() => space.writeCave(big + 400 * 4 - 4, [0, 0]), "past the room's end");
  assert.throws(() => space.writeCave(small - 4, [0]), "before the room");
});

test("Whetstone's save data is in the last three slots, the ones not kept", () => {
  assert.equal(KEPT_CARDS, GAME_CARDS - 6);
  assert.equal(KEPT_CARDS + SPARE_CARDS, GAME_CARDS - 3, "the spare slots end at SAVE_MORE's");
  assert.equal(SAVE_DATA, 0x666e0, "RF_SAVE_DATA in blob/rf.h");
  assert.equal(WEAPON_HISTORY, SAVE_DATA - CARD_BYTES);
  assert.equal(SAVE_MORE, SAVE_DATA - 2 * CARD_BYTES, "RF_SAVE_MORE in blob/rf.h");
});
