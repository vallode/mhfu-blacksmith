import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CARD_BYTES,
  CARD_SUMMARIES,
  CARD_SUMMARY_BYTES,
  CARD_TABLE,
  CARDS,
  KEPT_CARDS,
  SAVE_MORE,
  HUNTS_CARDS,
} from "../src/patches/guild-card-space.js";
import { SAVE, bootBlob } from "./game.js";
import { RF } from "./save-data.js";

/** rf.h's RF_SAVE_MORE: the received card slot two before the save data, after the hunts'. */
const MORE = SAVE + SAVE_MORE;
const MORE_CARD = KEPT_CARDS + HUNTS_CARDS;
const SUMMARY = SAVE + CARD_SUMMARIES + MORE_CARD * CARD_SUMMARY_BYTES;
const TABLE = SAVE + CARD_TABLE + MORE_CARD * 4;
/** The hunts' slots (hunt-log.c), from the first card not kept, with their summaries and table entries. */
const HUNTS = SAVE + CARDS + KEPT_CARDS * CARD_BYTES;
const HUNTS_SUMMARIES = SAVE + CARD_SUMMARIES + KEPT_CARDS * CARD_SUMMARY_BYTES;
const HUNTS_TABLE = SAVE + CARD_TABLE + KEPT_CARDS * 4;

function boot(setUp: (cpu: ReturnType<typeof bootBlob>["cpu"]) => void) {
  const g = bootBlob({ objects: [], externs: {} });
  setUp(g.cpu);
  g.init();
  return g.cpu;
}

test("RF_SAVE_MORE in blob/rf.h is SAVE_MORE, after the hunts' card slots", () => {
  assert.equal(RF.RF_SAVE_MORE_CARD, MORE_CARD);
  assert.equal(RF.RF_HUNTS_CARD, KEPT_CARDS);
  assert.equal(SAVE_MORE, RF.RF_SAVE_DATA! - 2 * RF.RF_SAVE_DATA_BYTES!);
});

test("a save new to rf_save_more: the received cards there and in the hunts' slots are cleared, with their summaries and entries", () => {
  const cpu = boot((cpu) => {
    cpu.fill(HUNTS, (HUNTS_CARDS + 1) * CARD_BYTES, 0x5a);
    cpu.fill(HUNTS_SUMMARIES, (HUNTS_CARDS + 1) * CARD_SUMMARY_BYTES, 0x33);
    for (let k = 0; k <= HUNTS_CARDS; k++) cpu.setU32(HUNTS_TABLE + k * 4, 0x1234);
    cpu.fill(HUNTS_SUMMARIES - CARD_SUMMARY_BYTES, CARD_SUMMARY_BYTES, 0x44); // the last kept card's
    cpu.fill(HUNTS - CARD_BYTES, CARD_BYTES, 0x44);
  });
  assert.deepEqual(
    cpu.bytes(HUNTS, HUNTS_CARDS * CARD_BYTES),
    Buffer.alloc(HUNTS_CARDS * CARD_BYTES),
  );
  assert.deepEqual(
    cpu.bytes(HUNTS_SUMMARIES, HUNTS_CARDS * CARD_SUMMARY_BYTES),
    Buffer.alloc(HUNTS_CARDS * CARD_SUMMARY_BYTES),
  );
  for (let k = 0; k < HUNTS_CARDS; k++) assert.equal(cpu.u32(HUNTS_TABLE + k * 4), 0);
  assert.deepEqual(cpu.bytes(HUNTS - CARD_BYTES, CARD_BYTES), Buffer.alloc(CARD_BYTES, 0x44));
  assert.equal(cpu.u32(MORE), 0, "its first word 0: an empty slot to the game");
  assert.equal(cpu.u32(MORE + 4), RF.RF_SAVE_MORE_MAGIC);
  assert.deepEqual(cpu.bytes(MORE + 8, CARD_BYTES - 8), Buffer.alloc(CARD_BYTES - 8));
  assert.deepEqual(cpu.bytes(SUMMARY, CARD_SUMMARY_BYTES), Buffer.alloc(CARD_SUMMARY_BYTES));
  assert.equal(cpu.u32(TABLE), 0);
  assert.deepEqual(
    cpu.bytes(HUNTS_SUMMARIES - CARD_SUMMARY_BYTES, CARD_SUMMARY_BYTES),
    Buffer.alloc(CARD_SUMMARY_BYTES, 0x44),
    "the kept cards' are left alone",
  );
});

test("a save with rf_save_more's magic keeps what's in it", () => {
  const cpu = boot((cpu) => {
    cpu.setU32(MORE + 4, RF.RF_SAVE_MORE_MAGIC!);
    cpu.fill(MORE + 8, 100, 0x5a);
    cpu.fill(SUMMARY, CARD_SUMMARY_BYTES, 0x33);
    cpu.fill(HUNTS, 100, 0x66); // hunt-log.c's
  });
  assert.deepEqual(cpu.bytes(HUNTS, 100), Buffer.alloc(100, 0x66));
  assert.deepEqual(cpu.bytes(MORE + 8, 100), Buffer.alloc(100, 0x5a));
  assert.deepEqual(cpu.bytes(SUMMARY, CARD_SUMMARY_BYTES), Buffer.alloc(CARD_SUMMARY_BYTES, 0x33));
});
