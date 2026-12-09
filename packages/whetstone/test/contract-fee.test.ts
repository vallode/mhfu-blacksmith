import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import {
  contractFee,
  contractFeeObjects,
  findContractFee,
  findQuestTown,
} from "../src/patches/contract-fee.js";
import { jalTo } from "../src/patches/mips.js";
import { GAME_TASK, SAVE, VADDR, bootBlob, elfWith } from "./game.js";

const BASE = VADDR;
const COPIES = [0x088bb390, 0x088bc46c];
const REFUND = 0x088553e8;
const MEMCPY = 0x0880c084;
const ADD_ZENNY = 0x0884fba4;
const SLOT = 0x09400000;
const FILE_BYTES = 0x6a938;
const ZENNY = 0x696f0;
const LOBBY = GAME_TASK;
const POLL = 0x09ab13c0;
const EXIT = 0x09a7b870;
const TOWN_GLOBAL = 0x09b22d70;
const TOWN = 0x09700000;

/** A lobby_task with the quest-taken check, and the bed's poll and Exit game (made-up places). */
function lobbyTask(edit: (buf: Buffer) => void = () => {}) {
  const buf = Buffer.alloc(0x40000);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(LOBBY, 0x08);
  buf.write("lobby_task.ovl", 0x20, "latin1");
  const words = (at: number, list: readonly number[]) =>
    list.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  words(0x80, [0x00821021, 0x90422d91, 0x0002102b, 0x03e00008]);
  // The lying motion, then the bed's poll and getting up.
  words(0x100, [0x240501ab]);
  words(0x130, [0x02002021, jalTo(POLL), 0xa200111c, 0x24030001]);
  words(0x140, [0x54430005, 0x24030002, jalTo(EXIT), 0x02002021]);
  // What it does with Exit game, from the poll's call on.
  words(0x134 + 0x24, [0x14430000, 0, 0x3c0209b2, jalTo(EXIT), 0x8c442d70]);
  edit(buf);
  return { index: 0, ovl: parseOvl(buf) };
}

test("contract fees: the town's global, where the quest-taken flag is", () => {
  assert.equal(findQuestTown(lobbyTask()), TOWN_GLOBAL);
  assert.equal(
    findQuestTown(lobbyTask((buf) => buf.writeUInt32LE(0x90422d92, 0x84))),
    "this game's quest-taken flag doesn't match",
  );
  assert.equal(
    findQuestTown(lobbyTask((buf) => buf.writeUInt32LE(0, 0x100))),
    "this game's bed doesn't match",
  );
  assert.equal(
    findQuestTown(lobbyTask((buf) => buf.writeUInt32LE(0, 0x134 + 0x30))),
    "this game's bed doesn't match",
  );
});

/** An EBOOT with the refund and the two save copies (EU's words and addresses). */
function eboot(edit: (words: Map<number, number>) => void = () => {}): Buffer {
  const words = new Map<number, number>();
  const at = (vaddr: number, list: readonly number[]) =>
    list.forEach((w, k) => words.set(vaddr + k * 4, w >>> 0));
  at(REFUND, [0x8c85047c, 0x10a00004, 0x00808021, jalTo(ADD_ZENNY), 0, 0xae00047c]);
  for (const call of COPIES) {
    at(call - 8, [0x24441000, 0x3c020006, jalTo(MEMCPY), 0x3446a938]);
  }
  edit(words);
  return elfWith(words, { size: 0xc0000, paddr: BASE });
}

test("contract fees: the finder takes the two save copies, and says why not", () => {
  const found = findContractFee(eboot());
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.copy, MEMCPY);
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    COPIES.map((call) => [call, MEMCPY]),
  );
  assert.equal(findContractFee(Buffer.alloc(0x40)), "the EBOOT isn't an ELF");
  assert.equal(
    findContractFee(eboot((w) => w.set(REFUND, 0x8c850480))),
    "this game's fee refund doesn't match",
  );
  const copies = "this game's save copies don't match";
  // One copy gone, and the two calling different routines.
  assert.equal(findContractFee(eboot((w) => w.set(COPIES[0]! + 4, 0))), copies);
  assert.equal(findContractFee(eboot((w) => w.set(COPIES[1]!, jalTo(ADD_ZENNY)))), copies);
});

test("contract fees: in with either way of saving with a quest taken", () => {
  const on = (saveAnywhere: boolean, onQuest: boolean) =>
    contractFee.on?.({
      "village.saveAnywhere": saveAnywhere,
      "house.onQuest": onQuest,
    } as never);
  assert.equal(on(false, false), false);
  assert.equal(on(true, false), true);
  assert.equal(on(false, true), true);
});

/** A save dialog's copy of the save into the file, with the blob in. */
function copy(fee: number, zenny: number, { bytes = FILE_BYTES, town = TOWN, taken = 1 } = {}) {
  const found = findContractFee(eboot());
  assert.ok(typeof found !== "string");
  const g = bootBlob({
    objects: contractFeeObjects(),
    externs: { rf_fee_copy: found.copy, rf_fee_town: TOWN_GLOBAL },
    hooks: { calls: found.calls },
  });
  const { cpu } = g;
  const copied: number[][] = [];
  cpu.native.set(MEMCPY, (c) => {
    const [to, from, count] = [c.reg[4]! >>> 0, c.reg[5]! >>> 0, c.reg[6]! >>> 0];
    copied.push([to, from, count]);
    c.setU32(to + ZENNY - 0x4a0, c.u32(from + ZENNY - 0x4a0));
    return to;
  });
  cpu.setU32(TOWN_GLOBAL, town);
  cpu.setU8(TOWN + 0x12d91, taken);
  cpu.setU32(SAVE + 0x47c, fee);
  cpu.setU32(SAVE + ZENNY, zenny);
  g.init();
  const results = g.hooks!.calls.map((stub) => {
    const result = cpu.call(stub, [SLOT, SAVE + 0x4a0, bytes]) >>> 0;
    return [result, cpu.u32(SLOT + ZENNY - 0x4a0)];
  });
  return { results, copied, live: cpu.u32(SAVE + ZENNY) };
}

test("contract fees: the file gets the fee back, the hunter's zenny stays", () => {
  const { results, copied, live } = copy(1400, 906862);
  assert.deepEqual(results, [
    [SLOT, 908262],
    [SLOT, 908262],
  ]);
  assert.deepEqual(copied[0], [SLOT, SAVE + 0x4a0, FILE_BYTES]);
  assert.equal(copied.length, 2, "the game's copy, once a call");
  assert.equal(live, 906862);
});

test("contract fees: nothing added with no fee out, and not past the game's cap", () => {
  assert.equal(copy(0, 906862).results[0]![1], 906862);
  assert.equal(copy(1400, 9999000).results[0]![1], 9999999);
});

test("contract fees: a fee left over once the quest is done isn't added", () => {
  assert.equal(copy(1400, 906862, { taken: 0 }).results[0]![1], 906862);
  assert.equal(copy(1400, 906862, { town: 0 }).results[0]![1], 906862);
});

test("contract fees: another copy of memory's is left alone", () => {
  assert.equal(copy(1400, 906862, { bytes: 0x100 }).results[0]![1], 906862);
});
