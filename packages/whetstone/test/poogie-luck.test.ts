import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Edits } from "../src/edits.js";
import { HOOK, writePickHook, type PickSite } from "../src/patches/game-hooks.js";
import { REASON } from "../src/patches/code-loader.js";
import { SAVE_DATA } from "../src/patches/guild-card-space.js";
import type { Segment } from "../src/patches/mips.js";
import {
  PICKER_SIGNATURE,
  PICKER_WORDS,
  QUEST_REWARD_SIGNATURE,
  QUEST_REWARD_WORDS,
  SAVE_POINTER_SIGNATURE,
  assembleQuestRewardWalk,
  findPetSites,
  poogieObjects,
  preparePoogieLuck,
} from "../src/patches/poogie-luck.js";
import { BLOB, GAME_TASK, VADDR, SAVE as SAVE_STRUCT, bootBlob, elfWith } from "./game.js";
import { saveField, saved } from "./save-data.js";

const CODE = 0x100;
const PICKER = VADDR + 0x400;
const SAVE_CODE = VADDR + 0xa00;
const QUEST_REWARDS = VADDR + 0xc00;
const SAVE = 0x089cc438;
const RNG_CONTEXT = 0x08a631a0;
const RNG = 0x088900c4;

const hi = (address: number) => (address + 0x8000) >>> 16;
const lo = (address: number) => address & 0xffff;

/** A minimal EBOOT ELF whose one segment holds the code the patch looks for. */
function fakeEboot(options: { pickers?: number } = {}): Buffer {
  const parts: [number, readonly number[]][] = [];
  const put = (vaddr: number, words: readonly number[]) => parts.push([vaddr, words]);

  for (let p = 0; p < (options.pickers ?? 1); p++) {
    const at = PICKER + p * 0x200;
    put(at, PICKER_SIGNATURE);
    // The RNG context load and call the patch reads its addresses from.
    put(at + 0x64, [
      0x3c020000 | hi(RNG_CONTEXT),
      0x8c440000 | lo(RNG_CONTEXT),
      0x0c000000 | (RNG >>> 2),
    ]);
    put(at + (PICKER_WORDS - 2) * 4, [0x03e00008, 0x27bd0020]);
  }
  put(SAVE_CODE, [
    0x3c020000 | hi(SAVE),
    0x8c420000 | lo(SAVE),
    ...SAVE_POINTER_SIGNATURE.slice(2),
  ]);
  put(QUEST_REWARDS, QUEST_REWARD_SIGNATURE);
  const elf = elfWith(parts, { size: 0x1000 });
  elf.writeUInt32LE(0x3c010006, CODE + SAVE_CODE - VADDR + 8);
  return elf;
}

function editsFor(elf: Buffer): { edits: Edits; copy: () => Buffer | null } {
  let copy: Buffer | null = null;
  const edits = { eboot: () => (copy ??= Buffer.from(elf)) } as unknown as Edits;
  return { edits, copy: () => copy };
}

const words = (buffer: Buffer, vaddr: number, n: number) =>
  Array.from({ length: n }, (_, k) => buffer.readUInt32LE(CODE + vaddr - VADDR + k * 4));

test("Poogie's luck finds the picker, the RNG and the save, and patches nothing until the loader is in", () => {
  const elf = fakeEboot();
  const { edits, copy } = editsFor(elf);
  const luck = preparePoogieLuck(elf, edits);
  assert.ok(typeof luck !== "string");
  assert.deepEqual(luck.externs, {
    rf_pick_rand: RNG,
    rf_pick_rng: RNG_CONTEXT,
    rf_poogie_test_rolls: 1,
    rf_poogie_perks: 0,
    rf_poogie_test_bonded: 0,
    rf_poogie_pet_site: 0,
    rf_poogie_pet_word: 0,
    rf_poogie_hunter: 0,
    rf_poogie_hunters: 0,
  });
  assert.equal(luck.pick.picker, PICKER);
  assert.deepEqual(luck.pick.prologue, PICKER_SIGNATURE.slice(0, 2));
  assert.equal(copy(), null, "nothing written yet");

  const skipped = luck.finish(false);
  assert.match(skipped.summary!, /not applied \(the code loader isn't in this image\)/);
  assert.equal(copy(), null);

  const report = luck.finish(true);
  assert.equal(report.summary, "Poogie: on");
  assert.match(report.notes[0]!, /Pet Poogie.*three times after 50 happy hunts and four after 200/);
  const out = copy()!;
  const walk = assembleQuestRewardWalk({ save: SAVE, picker: PICKER });
  assert.ok(walk.length <= QUEST_REWARD_WORDS);
  const written = words(out, QUEST_REWARDS, QUEST_REWARD_WORDS);
  assert.deepEqual(written.slice(0, walk.length), walk);
  assert.ok(written.slice(walk.length).every((w) => w === 0));
  const jals = walk
    .filter((w) => w >>> 26 === 0x03)
    .map((w) => ((w & 0x03ffffff) << 2) | 0x08000000);
  assert.deepEqual(jals, [PICKER]);
  // The game's code after the walk still reads the pick through $a2.
  assert.equal(words(out, QUEST_REWARDS + QUEST_REWARD_WORDS * 4, 1)[0], 0x94c40000);
  // Nothing else changes: the picker itself is the code loader's to hook.
  const start = CODE + QUEST_REWARDS - VADDR;
  out.fill(0, start, start + QUEST_REWARD_WORDS * 4);
  elf.fill(0, start, start + QUEST_REWARD_WORDS * 4);
  assert.ok(out.equals(elf));
});

test("the test build's lucky picks roll 1025 times, and its report says it isn't for play", () => {
  const elf = fakeEboot();
  const luck = preparePoogieLuck(elf, editsFor(elf).edits, { guaranteed: true });
  assert.ok(typeof luck !== "string");
  assert.equal(luck.externs.rf_poogie_test_rolls, 1025);
  const report = luck.finish(true);
  assert.match(report.summary!, /test build/);
  assert.match(report.notes.join(" "), /Not for play/);
});

test("Poogie's luck says why when a signature is missing or ambiguous", () => {
  assert.match(
    String(preparePoogieLuck(fakeEboot({ pickers: 0 }), editsFor(fakeEboot()).edits)),
    /doesn't match/,
  );
  assert.match(
    String(preparePoogieLuck(fakeEboot({ pickers: 2 }), editsFor(fakeEboot()).edits)),
    /doesn't match/,
  );
  const noRewards = fakeEboot();
  noRewards.fill(0, CODE + QUEST_REWARDS - VADDR, CODE + QUEST_REWARDS - VADDR + 8);
  assert.match(String(preparePoogieLuck(noRewards, editsFor(noRewards).edits)), /doesn't match/);
});

test("hook 5 points the picker's first two words at its entry", () => {
  const eboot = Buffer.alloc(16, 0xaa);
  const segment: Segment = { offset: 4, vaddr: 0x08804400, size: 12 };
  writePickHook(eboot, segment, { picker: 0x08804400, prologue: [0, 0] }, 0x08901d00);
  assert.equal(eboot.readUInt32LE(4), 0x08000000 | (0x08901d00 >>> 2));
  assert.equal(eboot.readUInt32LE(8), 0, "a nop in the delay slot");
  assert.equal(eboot.readUInt32LE(0), 0xaaaaaaaa);
  assert.equal(eboot.readUInt32LE(12), 0xaaaaaaaa);
});

/*
 * The blob in the test CPU: the game's picker (a stand-in that returns
 * GAME_PICK), its first words pointed at hook 5's stub, the RNG answered
 * from `rolls`, and the save struct with its flags and Whetstone's save data.
 */
const SAVE_VAR = 0x089cc438;
const RNG_STATE = 0x08a70000;
const GAME_PICKER = 0x08804400;
/** The hook code, which the code loader links into the blob. */
const HOOK_CODE = 0x09110000;
const WALK = 0x08805000;
const LIST = 0x09100000;
const LIST_HEADER = 0x09100400;
const QTY = 0x09100800;
const GAME_PICK = 0x1234;
/** A stand-in for reward-colors.c's rf_reward_picked, which the picker tells each pick. */
const REWARD_PICKED = 0x08806000;
/** And for elite.c's rf_elite_unraised. */
const UNRAISED = 0x08806100;
/** And for perks-fortune.c's rf_perks_fortune_undoubled. */
const UNDOUBLED = 0x08806200;
/** The stand-in: the game's prologue, then `lw $ra; li $v0, GAME_PICK; jr $ra; addiu $sp`. */
const GAME_PICKER_CODE = [
  0x27bdffe0,
  0xafbf0018,
  0x8fbf0018,
  0x34020000 | GAME_PICK,
  0x03e00008,
  0x27bd0020,
];
const PEN = 0;
const RARE = 1;
const TRUFFLE = 2;
const BELLY = 3;
const GENTLE = 4;
const LINGERING = 5;
const FAITHFUL = 6;
const DEVOTION = 7;
/** Gentle Hands: the pet action's word in lobby_task, and the hunter lookup. */
const PET_SITE = 0x09aacff4;
const PET_WORD = 0x86240698;
const HUNTER_FN = 0x088dcebc;
const HUNTERS_VAR = 0x09a4f0c4;
const HUNTERS = 0x09e00000;
const HUNTER = 0x09e01000;
const HAPPY_FLAG = 0x1ac;
const TUMBLE_FLAG = 0x1ab;
const DATA = SAVE_STRUCT + SAVE_DATA;
const MAGIC = 0x31534652;

function machine(
  options: {
    objects?: "runtime" | "poogie" | "none";
    testRolls?: number;
    perks?: boolean;
    bonded?: number;
    pet?: boolean;
    petSite?: number;
    /** An entry's chance without an elite's rise, by its place in the list. */
    unraised?: readonly number[];
    /** The same without Fortune's doubling. */
    undoubled?: readonly number[];
  } = {},
) {
  const objects = options.objects ?? "poogie";
  const site: PickSite = {
    picker: GAME_PICKER,
    prologue: [GAME_PICKER_CODE[0]!, GAME_PICKER_CODE[1]!],
  };
  const g = bootBlob({
    objects: objects === "poogie" ? poogieObjects() : [],
    externs: {
      rf_pick_rand: RNG,
      rf_pick_rng: RNG_CONTEXT,
      rf_poogie_test_rolls: options.testRolls ?? 1,
      rf_poogie_perks: options.perks ? 1 : 0,
      rf_poogie_test_bonded: options.bonded ?? 0,
      rf_poogie_pet_site: options.petSite ?? (options.pet ? PET_SITE : 0),
      rf_poogie_pet_word: options.pet ? PET_WORD : 0,
      rf_poogie_hunter: options.pet ? HUNTER_FN : 0,
      rf_poogie_hunters: options.pet ? HUNTERS_VAR : 0,
      rf_reward_picked: REWARD_PICKED,
      ...(options.unraised && { rf_elite_unraised: UNRAISED }),
      ...(options.undoubled && { rf_perks_fortune_undoubled: UNDOUBLED }),
    },
    hooks: { at: HOOK_CODE, pick: site },
    load: false,
  });
  const { cpu, blob } = g;
  const hooks = g.hooks!;
  cpu.load(GAME_PICKER, GAME_PICKER_CODE);
  const patched = Buffer.from(Uint32Array.from(GAME_PICKER_CODE).buffer);
  writePickHook(
    patched,
    { offset: 0, vaddr: GAME_PICKER, size: patched.length },
    site,
    hooks.pick!,
  );
  cpu.write(GAME_PICKER, patched);
  cpu.setU32(SAVE_VAR, SAVE_STRUCT);
  cpu.setU32(RNG_CONTEXT, RNG_STATE);

  let rolls: readonly number[] = [0];
  let rngCalls = 0;
  /** What the picker told the reward screen: `[quantity pointer, item, lucky]` a pick. */
  const told: [number, number, number][] = [];
  cpu.native.set(REWARD_PICKED, (c) => {
    told.push([c.reg[4]! >>> 0, c.reg[5]! >>> 0, c.reg[6]! >>> 0]);
    return 0;
  });
  cpu.native.set(UNRAISED, (c) => options.unraised![((c.reg[4]! >>> 0) - LIST) / 6]!);
  cpu.native.set(UNDOUBLED, (c) => options.undoubled![((c.reg[4]! >>> 0) - LIST) / 6]!);
  cpu.native.set(RNG, (c) => {
    assert.equal(c.reg[4]! >>> 0, RNG_STATE);
    assert.equal(c.reg[5], 0);
    return rolls[rngCalls++ % rolls.length]!;
  });
  const setFlag = (flag: number, on: boolean) => {
    const at = SAVE_STRUCT + 0x508 + (flag >> 4) * 2;
    const bit = 1 << (flag & 15);
    cpu.setU16(at, on ? cpu.u16(at) | bit : cpu.u16(at) & ~bit);
  };
  const init = (reason = 0) => {
    if (objects !== "none") {
      cpu.write(BLOB, blob.image);
      g.init(reason);
    }
  };
  /** One frame of the pad hook. */
  const frame = () => cpu.call(blob.symbols.get(`rf_hook${HOOK.pad}`)!, [0x08a62c00]);
  const happy = () => cpu.u16(saved("poogie_happy"));
  const setHappy = (n: number) => cpu.setU16(saved("poogie_happy"), n);
  /** A cleared quest's rewards hook. */
  const rewards = () => cpu.call(blob.symbols.get(`rf_hook${HOOK.rewards}`)!, [0x09f00000]);
  /** Owns Poogie's Pen perk `k` (its bit in poogie_perks). */
  const own = (k: number, on = true) => {
    const at = saved("poogie_perks");
    cpu.setU8(at, on ? cpu.u8(at) | (1 << k) : cpu.u8(at) & ~(1 << k));
  };
  const bonded = () => cpu.u16(saved("poogie_bonded"));
  const setBonded = (n: number) => cpu.setU16(saved("poogie_bonded"), n);
  const carry = () => cpu.u8(saved("poogie_carry"));

  /** Calls the game's picker on `entries`: `(chance, item)` or `(chance, item, quantity)`. */
  const pick = (
    entries: readonly (readonly number[])[],
    options: { rolls?: readonly number[]; quantity?: boolean } = {},
  ) => {
    rolls = options.rolls ?? [0];
    rngCalls = 0;
    [...entries.flat(), 0xffff].forEach((half, k) => cpu.setU16(LIST + k * 2, half));
    cpu.setU16(QTY, 0xbeef);
    const sp = (cpu.reg[29] = 0x09fff000);
    const item = cpu.call(GAME_PICKER, [LIST, options.quantity ? QTY : 0]);
    assert.equal(cpu.reg[29], sp, "the stack is as it was");
    return { item, quantity: cpu.u16(QTY), rngCalls };
  };

  /**
   * Runs the quest reward walk inline, as in the game's reward roll: `$s3`
   * the list, `$s6` its header, `$s1` the list's slot, `$s2` the box offset.
   */
  const walk = assembleQuestRewardWalk({ save: SAVE_VAR, picker: GAME_PICKER });
  cpu.load(WALK, [
    0x27bdffe0, // addiu $sp, $sp, -32
    0xafbf001c, // sw $ra, 28($sp)
    ...walk,
    ...new Array<number>(QUEST_REWARD_WORDS - walk.length).fill(0),
    0x8fbf001c, // lw $ra, 28($sp)
    0x03e00008, // jr $ra
    0x27bd0020, // addiu $sp, $sp, 32
  ]);
  const reward = (
    entries: readonly (readonly number[])[],
    options: { rolls: readonly number[]; header?: number; slot?: number },
  ) => {
    rolls = options.rolls;
    rngCalls = 0;
    [...entries.flat(), 0xffff].forEach((half, k) => cpu.setU16(LIST + k * 2, half));
    cpu.setU16(LIST_HEADER, options.header ?? 0);
    const box = SAVE_STRUCT + 0x390 + BOX_SLOT * 4;
    cpu.setU32(box, 0xcafecafe); // the slot's old contents
    for (let k = 16; k <= 23; k++) cpu.reg[k] = 0x1000 + k;
    cpu.reg[17] = options.slot ?? 1;
    cpu.reg[18] = BOX_SLOT * 4;
    cpu.reg[19] = LIST;
    cpu.reg[22] = LIST_HEADER;
    cpu.call(WALK);
    return { item: cpu.u16(box), amount: cpu.u16(box + 2), rngCalls, a2: cpu.reg[6]! >>> 0 };
  };
  return {
    cpu,
    blob,
    told,
    init,
    frame,
    pick,
    reward,
    setFlag,
    happy,
    setHappy,
    rewards,
    own,
    bonded,
    setBonded,
    carry,
  };
}

const A = 0x0101;
const B = 0x0202;
const C = 0x0303;
const D = 0x0404;
const TABLE = [
  [70, A],
  [25, B],
  [5, C],
];
const BOX_SLOT = 3;

test("the picker is the game's in a blob without rf_hook5", () => {
  const runtime = machine({ objects: "runtime" });
  runtime.init();
  assert.equal(runtime.pick(TABLE).item, GAME_PICK);
  const poogie = machine();
  poogie.init();
  assert.equal(poogie.pick(TABLE, { rolls: [99] }).item, C);
});

test("before a save is loaded the picker rolls once, whatever the save's flags say", () => {
  // The title's Gallery plays monster scenes with the quests' overlay.
  const m = machine({ perks: true });
  m.init(REASON.boot);
  m.setFlag(HAPPY_FLAG, true);
  const got = m.pick(TABLE, { rolls: [0, 99] });
  assert.equal(got.item, A);
  assert.equal(got.rngCalls, 1);
});

test("without a happy pet, the picker rolls once and walks the chances", () => {
  const m = machine();
  m.init();
  for (const [roll, item] of [
    [0, A],
    [69, A],
    [70, B],
    [94, B],
    [95, C],
    [99, C],
    [1234, A],
    [0xffffffff, C],
  ] as const) {
    const got = m.pick(TABLE, { rolls: [roll] });
    assert.equal(got.item, item, `roll ${roll}`);
    assert.equal(got.rngCalls, 1);
  }
});

test("with a happy pet, it rolls twice and keeps the rarer entry", () => {
  const m = machine();
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  assert.equal(m.pick(TABLE, { rolls: [10, 80] }).item, B);
  assert.equal(m.pick(TABLE, { rolls: [80, 10] }).item, B);
  assert.equal(m.pick(TABLE, { rolls: [96, 80] }).item, C);
  assert.equal(m.pick(TABLE, { rolls: [10, 20] }).item, A);
  assert.equal(m.pick(TABLE, { rolls: [10, 20] }).rngCalls, 2);
  // A tumble is no luck.
  m.setFlag(HAPPY_FLAG, false);
  m.setFlag(TUMBLE_FLAG, true);
  assert.equal(m.pick(TABLE, { rolls: [10, 99] }).rngCalls, 1);
});

test("affection: three rolls from 50 happy hunts, four from 200", () => {
  const m = machine();
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  for (const [happy, rolls] of [
    [0, 2],
    [49, 2],
    [50, 3],
    [199, 3],
    [200, 4],
    [0xffff, 4],
  ] as const) {
    m.setHappy(happy);
    assert.equal(m.pick(TABLE, { rolls: [1, 2, 3, 4, 5] }).rngCalls, rolls, `${happy} happy hunts`);
  }
  m.setHappy(50);
  assert.equal(m.pick(TABLE, { rolls: [10, 20, 97] }).item, C, "the third roll counts");
  m.setHappy(49);
  assert.equal(m.pick(TABLE, { rolls: [10, 20, 97] }).item, A);
});

test("the test build rolls 1025 times when lucky and once when not", () => {
  const m = machine({ testRolls: 1025 });
  m.init();
  assert.equal(m.pick(TABLE, { rolls: [10] }).rngCalls, 1);
  m.setFlag(HAPPY_FLAG, true);
  const sure = m.pick(TABLE, { rolls: Array.from({ length: 100 }, (_, k) => k) });
  assert.equal(sure.rngCalls, 1025);
  assert.equal(sure.item, C);
});

test("with quantities, entries are 6 bytes and the picked entry's quantity is written", () => {
  const m = machine();
  m.init();
  const entries = [
    [60, A, 1],
    [30, B, 2],
    [10, C, 3],
  ];
  assert.deepEqual(m.pick(entries, { rolls: [65], quantity: true }), {
    item: B,
    quantity: 2,
    rngCalls: 1,
  });
  m.setFlag(HAPPY_FLAG, true);
  assert.deepEqual(m.pick(entries, { rolls: [5, 95], quantity: true }), {
    item: C,
    quantity: 3,
    rngCalls: 2,
  });
});

test("an empty or all-zero list gives nothing, quantity 0, and never rolls", () => {
  const m = machine();
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  for (const entries of [
    [],
    [
      [0, A, 1],
      [0, B, 2],
    ],
  ]) {
    assert.deepEqual(m.pick(entries, { quantity: true }), {
      item: 0xffff,
      quantity: 0,
      rngCalls: 0,
    });
  }
  assert.deepEqual(m.pick([]).item, 0xffff);
});

test("zero-chance entries are never picked, lucky or not", () => {
  const m = machine();
  m.init();
  const entries = [
    [0, A],
    [50, B],
    [0, C],
    [50, D],
  ];
  for (const lucky of [false, true]) {
    m.setFlag(HAPPY_FLAG, lucky);
    for (let roll = 0; roll < 100; roll++) {
      const { item } = m.pick(entries, { rolls: [roll, 99 - roll] });
      assert.ok(item === B || item === D, `roll ${roll}: ${item}`);
    }
  }
});

test("each happy pet and tumble counts once, until the hunt clears its flag", () => {
  const m = machine();
  m.init();
  const tumbles = () => m.cpu.u16(saved("poogie_tumbles"));
  m.frame();
  assert.deepEqual([m.happy(), tumbles()], [0, 0]);
  m.setFlag(HAPPY_FLAG, true);
  for (let k = 0; k < 3; k++) m.frame();
  assert.equal(m.happy(), 1, "once while the flag stays set");
  m.setFlag(TUMBLE_FLAG, true);
  m.frame();
  m.frame();
  assert.deepEqual([m.happy(), tumbles()], [1, 1]);
  // The hunt ends: both clear. The next pet counts again.
  m.setFlag(HAPPY_FLAG, false);
  m.setFlag(TUMBLE_FLAG, false);
  m.frame();
  m.setFlag(HAPPY_FLAG, true);
  m.frame();
  assert.deepEqual([m.happy(), tumbles()], [2, 1]);
  // Loading the save again (the blob reloads) doesn't count the set flag twice.
  m.init();
  m.frame();
  assert.equal(m.happy(), 2);
  // The count stops at the top.
  m.setHappy(0xffff);
  m.setFlag(HAPPY_FLAG, false);
  m.frame();
  m.setFlag(HAPPY_FLAG, true);
  m.frame();
  assert.equal(m.happy(), 0xffff);
});

test("Whetstone's save data is cleared on first use and kept after", () => {
  const m = machine();
  m.cpu.fill(DATA, 4216, 0xab); // an old Guild Card
  m.cpu.setU32(DATA + 4216, 0x12345678); // past the slot: not ours
  m.init();
  assert.equal(m.cpu.u16(DATA), 0, "an empty Guild Card slot to the game");
  assert.equal(m.cpu.u32(saved("magic")), MAGIC);
  assert.equal(m.cpu.u32(DATA), 0);
  // All zero, but Poogie's Pen's mark that Bonded has started from the happy hunts, and the
  // welcome window, due (`intro`).
  const set = new Map([
    [saveField("poogie_seeded"), 1],
    [saveField("intro"), 1],
  ]);
  assert.ok(m.cpu.bytes(DATA + 8, 4208).every((b, k) => b === (set.get(k + 8) ?? 0)));
  assert.equal(m.cpu.u32(DATA + 4216), 0x12345678);
  m.setHappy(12);
  m.init(1);
  assert.equal(m.happy(), 12, "a reload keeps the count");
});

test("the quest reward walk through the blob picks what the game's would, without a happy pet", () => {
  const m = machine();
  m.init();
  const REWARDS = [
    [50, A, 1],
    [35, B, 2],
    [15, C, 3],
  ];
  for (const [header, slot] of [
    [0, 0],
    [0, 4],
    [0x8000, 0],
    [0x8000, 2],
  ] as const) {
    for (const roll of [0, 49, 50, 84, 85, 99, 1234, 0xff52]) {
      const got = m.reward(REWARDS, { rolls: [roll], header, slot });
      assert.deepEqual(
        [got.item, got.amount],
        vanillaQuestReward(REWARDS, header, slot, roll),
        `header ${header}, slot ${slot}, roll ${roll}`,
      );
      assert.equal(got.rngCalls, 1, "one roll, like the game's");
      assert.equal(got.a2, SAVE_STRUCT + 0x390 + BOX_SLOT * 4, "$a2 left at the slot");
      const inputs: Record<number, number> = {
        17: slot,
        18: BOX_SLOT * 4,
        19: LIST,
        22: LIST_HEADER,
      };
      for (let k = 16; k <= 23; k++)
        assert.equal(m.cpu.reg[k]! >>> 0, inputs[k] ?? 0x1000 + k, `$${k}`);
    }
  }
});

test("with a happy pet, quest rewards keep the rarer entry; a forced first entry stays", () => {
  const m = machine();
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  const REWARDS = [
    [50, A, 1],
    [35, B, 2],
    [15, C, 3],
  ];
  const lucky = (rolls: number[], header = 0, slot = 1) =>
    m.reward(REWARDS, { rolls, header, slot });
  assert.deepEqual([lucky([10, 90]).item, lucky([10, 90]).amount], [C, 3]);
  assert.equal(lucky([60, 10]).item, B);
  assert.equal(lucky([10, 20]).item, A);
  assert.equal(lucky([10, 90]).rngCalls, 2);
  assert.deepEqual([lucky([90, 95], 0x8000, 0).item, lucky([90, 95], 0x8000, 0).amount], [A, 1]);
  assert.equal(lucky([90, 95], 0x8000, 1).item, C);
});

test("each pick tells the reward screen its slot, item and whether the luck made it rarer", () => {
  const m = machine();
  m.init();
  const ENTRIES = [
    [50, A, 1],
    [35, B, 2],
    [15, C, 3],
  ];
  const told = (rolls: number[]) => {
    m.told.length = 0;
    m.reward(ENTRIES, { rolls });
    assert.equal(m.told.length, 1);
    return m.told[0]!;
  };
  const amount = SAVE_STRUCT + 0x390 + BOX_SLOT * 4 + 2;
  // Without a happy pet: one roll, never lucky.
  assert.deepEqual(told([90]), [amount, C, 0]);
  m.setFlag(HAPPY_FLAG, true);
  // The second roll rarer: lucky. The first already the rarer, or as rare: not.
  assert.deepEqual(told([10, 90]), [amount, C, 1]);
  assert.deepEqual(told([90, 10]), [amount, C, 0]);
  assert.deepEqual(told([10, 20]), [amount, A, 0]);
  // A rarer entry of the same item (another amount) didn't change the reward: not lucky.
  m.told.length = 0;
  m.reward(
    [
      [30, A, 1],
      [10, A, 2],
      [60, B, 1],
    ],
    { rolls: [5, 35] },
  );
  assert.deepEqual(m.told, [[amount, A, 0]]);
  // A carve, with no quantity: told with 0. An empty list: 0xFFFF, not lucky.
  m.told.length = 0;
  m.pick(
    [
      [60, A],
      [40, B],
    ],
    { rolls: [10, 70] },
  );
  assert.deepEqual(m.told, [[0, B, 1]]);
  m.told.length = 0;
  m.pick([]);
  assert.deepEqual(m.told, [[0, 0xffff, 0]]);
});

test("the forced first entry skips zero-chance entries, and an item 0 pick clears the slot", () => {
  const m = machine();
  m.init();
  const forced = m.reward(
    [
      [0, B, 2],
      [60, A, 1],
      [40, C, 3],
    ],
    { rolls: [99], header: 0x8000, slot: 0 },
  );
  assert.deepEqual([forced.item, forced.amount], [A, 1]);
  const empty = m.reward(
    [
      [80, 0, 5],
      [20, C, 1],
    ],
    { rolls: [10] },
  );
  assert.deepEqual([empty.item, empty.amount], [0, 0]);
});

test("RF_SAVE_DATA in blob/rf.h is SAVE_DATA", () => {
  const header = readFileSync(new URL("../blob/rf.h", import.meta.url), "utf8");
  assert.equal(Number(/#define RF_SAVE_DATA (0x[0-9A-Fa-f]+)/.exec(header)?.[1]), SAVE_DATA);
});

/** The game's inline quest reward walk, for comparison: (rng & 0xFFFF) % total, forced first slot. */
function vanillaQuestReward(
  entries: readonly (readonly number[])[],
  header: number,
  slot: number,
  roll: number,
): [number, number] {
  const total = entries.reduce((sum, [chance]) => (sum + chance!) & 0xffff, 0);
  const pick = header === 0x8000 && slot === 0 ? 0 : (roll & 0xffff) % total;
  let running = 0;
  for (const [chance, item, amount] of entries) {
    running = (running + chance!) & 0xffff;
    if (pick < running) return [item!, amount!];
  }
  throw new Error("no entry");
}

test("Poogie's Pen and Truffle Hunter each add a roll, with the Guild perks on", () => {
  const m = machine({ perks: true });
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  assert.equal(m.pick(TABLE).rngCalls, 2, "no perks owned");
  m.own(PEN);
  assert.equal(m.pick(TABLE).rngCalls, 3);
  m.own(TRUFFLE);
  assert.equal(m.pick(TABLE).rngCalls, 4);
  m.setHappy(200);
  assert.equal(m.pick(TABLE).rngCalls, 6, "and affection's two");

  const off = machine({ perks: false });
  off.init();
  off.setFlag(HAPPY_FLAG, true);
  off.own(PEN);
  off.own(TRUFFLE);
  assert.equal(off.pick(TABLE).rngCalls, 2, "the bits do nothing without the Guild perks");
});

test("Belly Rub makes a tumble lucky, one roll less; Devotion makes every hunt lucky", () => {
  const m = machine({ perks: true });
  m.init();
  m.own(PEN);
  m.setFlag(TUMBLE_FLAG, true);
  assert.equal(m.pick(TABLE).rngCalls, 1, "a tumble alone");
  m.own(BELLY);
  assert.equal(m.pick(TABLE).rngCalls, 2);
  m.setFlag(TUMBLE_FLAG, false);
  assert.equal(m.pick(TABLE).rngCalls, 1, "no pet");
  m.own(DEVOTION);
  assert.equal(m.pick(TABLE).rngCalls, 3, "Devotion: no pet needed");
});

test("Rare Scent doubles a lucky pick's rarest entries", () => {
  const LIST = [
    [90, A],
    [6, B],
    [4, C],
  ];
  const m = machine({ perks: true });
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  // Without it, 100 % 100 lands on A.
  assert.equal(m.pick(LIST, { rolls: [100, 0] }).item, A);
  m.own(RARE);
  // With it the total is 104 (C, the only entry within 1.25 times the least, counts 8), and
  // 100 lands on C.
  assert.equal(m.pick(LIST, { rolls: [100, 0] }).item, C);
  assert.equal(m.pick(LIST, { rolls: [95, 0] }).item, B);
  assert.equal(m.pick(LIST, { rolls: [96, 0] }).item, C);
  assert.equal(m.pick(LIST, { rolls: [104, 0] }).item, A, "the roll wraps at 104");
  m.setFlag(HAPPY_FLAG, false);
  assert.equal(m.pick(LIST, { rolls: [100] }).item, A, "only on a lucky pick");
  // A list whose least chance is over 20 is left alone.
  m.setFlag(HAPPY_FLAG, true);
  assert.equal(
    m.pick(
      [
        [60, A],
        [40, B],
      ],
      { rolls: [100, 0] },
    ).item,
    A,
  );
});

test("Rare Scent tells the rare entries an elite raised by the quest's own chances", () => {
  const m = machine({ perks: true, unraised: [70, 16] });
  m.init();
  m.setFlag(HAPPY_FLAG, true);
  m.own(RARE);
  // 16 raised to 24, which counts 48: the total is 118, and 117 lands on it.
  const raised = [
    [70, A, 1],
    [24, B, 1],
  ];
  assert.equal(m.pick(raised, { rolls: [117, 0], quantity: true }).item, B);
  assert.equal(
    m.pick(raised, { rolls: [118, 0], quantity: true }).item,
    A,
    "the roll wraps at 118",
  );
});

test("a lucky pick keeps the rarer entry by the quest's own chances, whatever raised the rarer past it", () => {
  // An elite's rise: 13 to 20, past the 15 it left alone. And Fortune's doubling: 10 to 20.
  for (const made of [{ unraised: [60, 15, 13] }, { undoubled: [60, 15, 10] }]) {
    const m = machine(made);
    m.init();
    m.setFlag(HAPPY_FLAG, true);
    const list = [
      [60, A, 1],
      [15, B, 1],
      [20, C, 1],
    ];
    assert.equal(m.pick(list, { rolls: [80, 60], quantity: true }).item, C);
    assert.equal(m.pick(list, { rolls: [60, 80], quantity: true }).item, C);
  }
});

test("Bonded counts cleared hunts after a happy pet, twice with Faithful Friend", () => {
  const m = machine({ perks: true });
  m.init();
  assert.equal(m.bonded(), 0);
  m.rewards();
  assert.equal(m.bonded(), 0, "no pet");
  m.setFlag(TUMBLE_FLAG, true);
  m.rewards();
  assert.equal(m.bonded(), 0, "a tumble");
  m.setFlag(HAPPY_FLAG, true);
  m.rewards();
  assert.equal(m.bonded(), 1);
  m.own(FAITHFUL);
  m.rewards();
  assert.equal(m.bonded(), 3);
  m.setBonded(0xfffe);
  m.rewards();
  assert.equal(m.bonded(), 0xffff, "it stops at the top");
});

test("Bonded starts from the save's happy hunts once, and from a test build's count", () => {
  const m = machine();
  m.init();
  m.setHappy(42);
  m.cpu.setU8(saved("poogie_seeded"), 0); // not yet seeded
  m.init();
  assert.equal(m.bonded(), 42);
  m.setBonded(5);
  m.init();
  assert.equal(m.bonded(), 5, "only once");

  const t = machine({ bonded: 1000 });
  t.init();
  assert.equal(t.bonded(), 1000);
  t.setBonded(1200);
  t.init();
  assert.equal(t.bonded(), 1200, "never lowered");
});

test("Lingering Luck carries a happy hunt's luck to the next cleared one", () => {
  const m = machine({ perks: true });
  m.init();
  m.own(PEN);
  m.setFlag(HAPPY_FLAG, true);
  m.rewards();
  assert.equal(m.carry(), 0, "not owned");
  m.own(LINGERING);
  m.rewards();
  assert.equal(m.carry(), 1);
  m.setFlag(HAPPY_FLAG, false); // the game clears the flags as the hunt ends
  assert.equal(m.pick(TABLE).rngCalls, 3, "the next hunt is lucky");
  m.rewards();
  assert.equal(m.carry(), 0, "and spends it");
  assert.equal(m.pick(TABLE).rngCalls, 1);
});

/** The game's count after `frames` frames of a pet with Gentle Hands. */
function gentleCount(frames: number) {
  if (frames < 240) return frames;
  if (frames < 300) return 260 + Math.floor(((frames - 240) * 20) / 60);
  return frames - 20;
}

test("Gentle Hands slows the pet's count through a wider happy window", () => {
  const run = (options: { gentle: boolean; lobby?: boolean }) => {
    const m = machine({ perks: true, pet: true });
    m.init();
    if (options.gentle) m.own(GENTLE);
    m.cpu.setU32(PET_SITE, options.lobby === false ? 0 : PET_WORD);
    m.cpu.setU32(HUNTERS_VAR, HUNTERS);
    m.cpu.setU8(SAVE_STRUCT + 0x28, 1);
    m.cpu.native.set(HUNTER_FN, (c) => {
      assert.equal(c.reg[4]! >>> 0, HUNTERS);
      return c.reg[5] === 1 ? HUNTER : 0;
    });
    // The hunter petting Poogie: action 0x1F, step 1, its count zeroed by step 0.
    m.cpu.setU8(HUNTER + 0x299, 0x1f);
    m.cpu.setU8(HUNTER + 0x1d5, 1);
    m.cpu.setU16(HUNTER + 0x698, 0);
    const seen: number[] = [];
    for (let frame = 1; frame <= 330; frame++) {
      m.frame();
      // The action: one more, then the comparisons read it.
      const count = (m.cpu.u16(HUNTER + 0x698) + 1) & 0xffff;
      m.cpu.setU16(HUNTER + 0x698, count);
      seen.push(count);
    }
    return seen;
  };
  const gentle = run({ gentle: true });
  gentle.forEach((count, k) => assert.equal(count, gentleCount(k + 1), `frame ${k + 1}`));
  const happy = gentle.filter((c) => c >= 260 && c < 280).length;
  assert.equal(happy, 60, "three times the game's 20 frames");
  const plain = run({ gentle: false });
  plain.forEach((count, k) => assert.equal(count, k + 1));
  const elsewhere = run({ gentle: true, lobby: false });
  elsewhere.forEach((count, k) => assert.equal(count, k + 1), "only with lobby_task loaded");
});

test("Gentle Hands is offered only when the pet action was found", () => {
  const can = (options: { pet?: boolean; petSite?: number }) => {
    const m = machine(options);
    m.init();
    return m.cpu.call(m.blob.symbols.get("rf_poogie_can")!) >>> 0;
  };
  assert.equal((can({ petSite: 0 }) >> GENTLE) & 1, 0, "no pet action: not offered");
  assert.equal((can({ pet: true }) >> GENTLE) & 1, 1, "found: offered");
});

test("without the pet action, Gentle Hands leaves the pet's count alone", () => {
  const m = machine({ perks: true, pet: true, petSite: 0 });
  m.init();
  m.own(GENTLE);
  // The broken code would read the pet action's word from address 0.
  m.cpu.setU32(0, PET_WORD);
  m.cpu.native.set(0, () => {
    throw new Error("called 0");
  });
  m.cpu.setU32(HUNTERS_VAR, HUNTERS);
  m.cpu.setU8(SAVE_STRUCT + 0x28, 1);
  m.cpu.native.set(HUNTER_FN, (c) => {
    assert.equal(c.reg[4]! >>> 0, HUNTERS);
    return c.reg[5] === 1 ? HUNTER : 0;
  });
  m.cpu.setU8(HUNTER + 0x299, 0x1f);
  m.cpu.setU8(HUNTER + 0x1d5, 1);
  m.cpu.setU16(HUNTER + 0x698, 250);
  m.frame();
  assert.equal(m.cpu.u16(HUNTER + 0x698), 250, "the count stays as it was");
});

test("Gentle Hands finds the pet action and the hunter lookup", () => {
  // The pet action's dispatch: entry 0x1F of a table calling the handler that holds the signature.
  const base = GAME_TASK;
  const buf = Buffer.alloc(0x400);
  const words = (at: number, ws: readonly number[]) =>
    ws.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at + k * 4));
  const handler = base + 0x100;
  const signature = [
    0x86240698, 0x28830118, 0x54600004, 0x2883010c, 0x24030003, 0x10000019, 0xa223069a,
  ];
  words(0x180, signature);
  const table = base + 0x300;
  // lbu $v1, 0x299($s3); sltiu $at, $v1, 0x20; beqz; nop; lui $a0, hi; sll; addiu $a0, lo
  words(0x20, [
    0x92630299,
    0x2c610020,
    0x10200000,
    0,
    0x3c040000 | ((table + 0x8000) >>> 16),
    0x00031880,
    0x24840000 | (table & 0xffff),
  ]);
  const kase = base + 0x80;
  words(0x300 + 0x1f * 4, [kase]);
  words(0x80, [0x0c000000 | ((handler >>> 2) & 0x03ffffff)]);

  const hunter = 0x08804800;
  const parts: [number, readonly number[]][] = [];
  const lookup = (at: number) =>
    parts.push([
      VADDR + at,
      [0x3c0209a5, 0x8c44f0c4, 0x90650028, 0x0c000000 | ((hunter >>> 2) & 0x03ffffff)],
    ]);
  [0x40, 0x80, 0xc0].forEach(lookup);
  parts.push([VADDR + 0x800 + 0x24, [0x8c42000c, 0x03e00008]]);
  const eboot = elfWith(parts, { size: 0x1f00 });

  assert.deepEqual(findPetSites(eboot, { buf, base }), {
    site: base + 0x180,
    word: 0x86240698,
    hunter,
    hunters: 0x09a4f0c4,
  });
  const twoLookups = Buffer.from(eboot);
  twoLookups.fill(0, 0x100 + 0xc0, 0x100 + 0xd0);
  assert.match(String(findPetSites(twoLookups, { buf, base })), /hunter lookup/);
  const noCase = Buffer.from(buf);
  noCase.writeUInt32LE(0, 0x80);
  assert.match(String(findPetSites(eboot, { buf: noCase, base })), /pet code/);
});
