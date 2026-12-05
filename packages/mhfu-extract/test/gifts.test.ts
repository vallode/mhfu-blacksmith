import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl, type OvlFile } from "../src/container/ovl.js";
import { emitGifts } from "../src/emit/gifts.js";
import {
  ACTION_CASES,
  ACTION_COUNT,
  ACTION_END,
  GIFT_GIVERS,
  GIVE_ITEM,
  HUNTED,
  JUST_TALK,
  MHF2_ITEM_COUNT,
  MHF2_ITEMS,
  QUEST_CLEARED,
  RECIPES_KNOWN,
  SET_FLAG,
  START_ACTION,
  TEST_FLAG,
  alchemyOf,
  huntOf,
  questsOf,
  readGifts,
  readMhf2Items,
} from "../src/tables/gifts.js";

const LOBBY = 0x09a5f200;
const SUB = 0x09c19000;

/** An overlay of `size` zero bytes with words at the given vaddrs. */
function overlay(name: string, base: number, size: number, words: Map<number, number>): OvlFile {
  const buf = Buffer.alloc(size);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(base, 0x08);
  buf.writeUInt32LE(base + size, 0x1c);
  buf.write(name, 0x20, "latin1");
  for (const [vaddr, word] of words) buf.writeUInt32LE(word >>> 0, vaddr - base);
  return parseOvl(buf);
}

const jal = (target: number) => 0x0c000000 | ((target >>> 2) & 0x03ffffff);
const li = (reg: number, n: number) => 0x24000000 | (reg << 16) | n;
const [A1, A2] = [5, 6];
const NOP = 0;
const JR_RA = 0x03e00008;
const B = 0x10000001;

// Conditions in game_sub: each returns whether its quests are cleared.
const ONE = SUB + 0x100; // quest = its argument
const BOTH = SUB + 0x200; // 10509 and 10501
const NONE = SUB + 0x300; // true with no quest asked about
const LUNASTRA = SUB + 0x400; // monster 64 hunted once
const TEN_HUNTS = SUB + 0x480; // monster 6 hunted ten times
const ALCHEMY = SUB + 0x500; // 18 Alchemy combinations known
const ALL_RECIPES = SUB + 0x580; // 172 combinations of any kind known

function gameSub(): OvlFile {
  const words = new Map<number, number>();
  const put = (at: number, code: number[]) => code.forEach((w, i) => words.set(at + i * 4, w));
  // j QUEST_CLEARED
  put(ONE, [0x08000000 | ((QUEST_CLEARED >>> 2) & 0x03ffffff), NOP]);
  put(BOTH, [
    0x03e08021, // move s0, ra
    jal(QUEST_CLEARED),
    li(A1, 10509),
    0x10400003, // beqz v0, out
    NOP,
    jal(QUEST_CLEARED),
    li(A1, 10501),
    0x02000008, // out: jr s0
    NOP,
  ]);
  put(NONE, [JR_RA, li(2, 1)]);
  const hunts = (at: number, monster: number, times: number) =>
    put(at, [li(A1, monster), 0x08000000 | ((HUNTED >>> 2) & 0x03ffffff), li(A2, times)]);
  hunts(LUNASTRA, 64, 1);
  hunts(TEN_HUNTS, 6, 10);
  const recipes = (at: number, kind: number, count: number) =>
    put(at, [
      0x03e08021, // move s0, ra
      jal(RECIPES_KNOWN),
      li(A1, kind),
      0x38420000 | count, // xori v0, v0, count
      0x02000008, // jr s0
      0x2c420001, // sltiu v0, v0, 1
    ]);
  recipes(ALCHEMY, 3, 18);
  recipes(ALL_RECIPES, 2, 172);
  return overlay("game_sub.ovl", SUB, 0x600, words);
}

interface Step {
  /** Comes after the flag for having met them, and the talk without it. */
  opening?: boolean;
  condition: [target: number, a1: number];
  flag: number;
  action: number;
  give?: [item: number, amount: number];
  /** The flag the action sets, where it isn't the one tested. */
  sets?: number;
}

function lobbyTask(steps: Step[]): OvlFile {
  const words = new Map<number, number>();
  for (const { check } of GIFT_GIVERS) words.set(check, JR_RA);
  let at = GIFT_GIVERS[0].check;
  const push = (w: number) => {
    words.set(at, w);
    at += 4;
  };
  for (const s of steps) {
    if (s.opening) for (const w of [jal(TEST_FLAG), li(A1, 0x2b), jal(JUST_TALK), NOP]) push(w);
    for (const [target, a1] of [s.condition, [TEST_FLAG, s.flag], [START_ACTION, s.action]]) {
      push(jal(target!));
      push(li(A1, a1!));
    }
  }
  push(JR_RA);
  const empty = LOBBY + 0x100;
  words.set(empty, B);
  for (let i = 0; i < ACTION_COUNT; i++) words.set(ACTION_CASES + i * 4, empty);
  steps.forEach((s, i) => {
    at = LOBBY + 0x200 + i * 0x40;
    words.set(ACTION_CASES + s.action * 4, at);
    if (s.give) {
      push(li(A1, s.give[0]));
      push(jal(GIVE_ITEM));
      push(li(A2, s.give[1]));
    }
    push(jal(SET_FLAG));
    push(li(A1, s.sets ?? s.flag));
    push(B);
  });
  return overlay("lobby_task.ovl", LOBBY, ACTION_CASES - LOBBY + 0x1000, words);
}

test("a condition's quests are the ones it can't do without", () => {
  const sub = gameSub();
  assert.deepEqual(questsOf(sub, { target: ONE, a1: 10203 }), [10203]);
  assert.deepEqual(questsOf(sub, { target: BOTH, a1: null }), [10501, 10509]);
  assert.equal(questsOf(sub, { target: NONE, a1: null }), null);
  // Code outside the overlay isn't a condition it can answer.
  assert.equal(questsOf(sub, { target: TEST_FLAG, a1: 1 }), null);
});

test("gifts are read from each check, with their item, amount and quests", () => {
  const lobby = lobbyTask([
    { condition: [ONE, 10203], flag: 0x184, action: 8, give: [907, 1] },
    // Says something and gives nothing.
    { condition: [ONE, 10104], flag: 0x182, action: 5 },
    { condition: [BOTH, 0], flag: 0x18c, action: 0x10, give: [914, 1] },
    // Not tied to a quest.
    { condition: [NONE, 0], flag: 0x190, action: 0x14, give: [84, 3] },
    // Sets another flag than the one tested, so it isn't a once-only gift.
    { condition: [ONE, 10302], flag: 0x186, action: 0xa, give: [907, 2], sets: 0x187 },
  ]);
  assert.deepEqual(readGifts(lobby, gameSub()), [
    { npc: "village-chief", item: 907, amount: 1, quests: [10203] },
    { npc: "village-chief", item: 914, amount: 1, quests: [10501, 10509] },
  ]);
});

test("a hunt and the Alchemy combinations are conditions too", () => {
  const sub = gameSub();
  assert.equal(huntOf(sub, { target: LUNASTRA, a1: null }), 64);
  assert.equal(huntOf(sub, { target: TEN_HUNTS, a1: null }), null);
  assert.equal(huntOf(sub, { target: ONE, a1: 10203 }), null);
  assert.equal(alchemyOf(sub, { target: ALCHEMY, a1: null }), 18);
  assert.equal(alchemyOf(sub, { target: ALL_RECIPES, a1: null }), null);
  assert.equal(alchemyOf(sub, { target: NONE, a1: null }), null);
});

test("a check's opening flag and introduction aren't part of its first gift", () => {
  const lobby = lobbyTask([
    { opening: true, condition: [ALCHEMY, 0], flag: 0x23, action: 0x1f, give: [6, 1] },
    { condition: [LUNASTRA, 0], flag: 0x2d, action: 0x21, give: [913, 1] },
  ]);
  assert.deepEqual(readGifts(lobby, gameSub()), [
    { npc: "village-chief", item: 6, amount: 1, alchemy_recipes: 18 },
    { npc: "village-chief", item: 913, amount: 1, hunted: 64 },
  ]);
});

test("a gift with two routes is told from its follow-up for both", () => {
  const A = 2201;
  const B_QUEST = 11201;
  const words = new Map<number, number>();
  for (const { check } of GIFT_GIVERS) words.set(check, JR_RA);
  const put = (at: number, code: number[]) => code.forEach((w, i) => words.set(at + i * 4, w));
  // Branches on v0, `n` instructions past the delay slot.
  const ifSet = (n: number) => 0x14400000 | n;
  const ifClear = (n: number) => 0x10400000 | n;
  const jrS0 = 0x02000008;
  put(GIFT_GIVERS[0].check, [
    0x03e08021, // move s0, ra
    ...[jal(ONE), li(A1, A), ifSet(5), NOP],
    ...[jal(ONE), li(A1, B_QUEST), ifClear(9), NOP],
    ...[jal(TEST_FLAG), li(A1, 0x59), ifSet(5), NOP],
    ...[jal(START_ACTION), li(A1, 0x2b), jrS0, NOP],
    // The first branches land here.
    NOP,
    ...[jal(ONE), li(A1, A), ifClear(13), NOP],
    ...[jal(ONE), li(A1, B_QUEST), ifClear(9), NOP],
    ...[jal(TEST_FLAG), li(A1, 0x1c1), ifSet(5), NOP],
    ...[jal(START_ACTION), li(A1, 0x2c), jrS0, NOP],
    ...[NOP, jrS0, NOP, JR_RA],
  ]);
  const empty = LOBBY + 0x100;
  words.set(empty, B);
  for (let i = 0; i < ACTION_COUNT; i++) words.set(ACTION_CASES + i * 4, empty);
  const give = (action: number, amount: number, flag: number) => {
    const at = LOBBY + 0x200 + action * 0x40;
    words.set(ACTION_CASES + action * 4, at);
    put(at, [
      ...[li(A1, 226), jal(GIVE_ITEM), li(A2, amount)],
      ...[jal(SET_FLAG), li(A1, flag), B, NOP],
      ...[0x08000000 | ((ACTION_END >>> 2) & 0x03ffffff), NOP],
    ]);
  };
  give(0x2b, 3, 0x59);
  give(0x2c, 5, 0x1c1);
  const lobby = overlay("lobby_task.ovl", LOBBY, ACTION_CASES - LOBBY + 0x1000, words);
  assert.deepEqual(readGifts(lobby, gameSub()), [
    { npc: "village-chief", item: 226, amount: 3, quests: [A, B_QUEST], any: true },
    { npc: "village-chief", item: 226, amount: 5, quests: [A, B_QUEST] },
  ]);
});

test("the Freedom 2 items' table is read, and one with repeats isn't it", () => {
  const edit = (change: (ids: Buffer) => void) => {
    const base = LOBBY;
    const at = MHF2_ITEMS - base;
    const buf = Buffer.alloc(at + MHF2_ITEM_COUNT * 2);
    buf.write("MWo3", 0, "latin1");
    buf.writeUInt32LE(base, 0x08);
    for (let i = 1; i < MHF2_ITEM_COUNT; i++) buf.writeUInt16LE(i + 228, at + i * 2);
    change(buf.subarray(at));
    return parseOvl(buf);
  };
  const ids = readMhf2Items(
    edit(() => {}),
    1262,
  );
  assert.equal(ids?.[681], 909);
  assert.equal(
    readMhf2Items(
      edit((t) => t.writeUInt16LE(909, 4)),
      1262,
    ),
    null,
  );
  assert.equal(
    readMhf2Items(
      edit((t) => t.writeUInt16LE(1262, 4)),
      1262,
    ),
    null,
  );

  const out = emitGifts([], ids!);
  assert.deepEqual(out.mhf2_only, [909, 910, 936]);
  assert.deepEqual(emitGifts([], [0, 909]).mhf2_only, [909]);
  assert.equal(out.comrade_ticket.item, 918);
});
