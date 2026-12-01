/**
 * The Guild perks' Felyne island: three parts, each found on its own. The
 * blob code is `blob/perks-felyne.c`; this finds each part's calls, the
 * game's addresses and the tables it needs per disc.
 *
 * The first part (`prepareFelyne`, four calls of hook 8): the Comrade's Bell,
 * the comrade's Attack and Defense, and the Kitchen's three steps.
 *
 * What the game does (EU; the JP (FUC) disc's code matches the signatures,
 * at other addresses):
 *
 * - The meal's per-chef roll is in `game_sub.ovl` (EU 0x09C1DBA0), which is
 *   loaded in town and in a quest (the callers are in `lobby_task` and
 *   `game_task`). For each working chef it works out a chance from the
 *   chef's type and level, then calls the EBOOT's `rand()` (EU 0x088900C4)
 *   and triggers the skill when chance >= rand() % 10000. The `jal rand` is
 *   the hook: answering it with a smaller roll scales the chance.
 * - A comrade's stats are refreshed in `game_task` (EU 0x09A869C8 attack,
 *   0x09A86C10 defense). It asks `has_skill(owner, 0xC0)` and adds 0x28
 *   (+40) to the attack, and `has_skill(owner, 0xC1)` and adds 0x3C (+60) to
 *   the defense. Answering those with 1 is the hook.
 * - When a comrade's faint is checked (EU 0x09A87118), it calls the
 *   EBOOT's animation check (EU 0x08864348) on its downed motion (comrade
 *   + 0x324 == 0x44C) and, on a non-zero answer, clears the fainted flag
 *   (+0x15CB) and the revive latch (+0x15D0). Answering that check with 1
 *   for a comrade (its species, +0x1E8, is 0x0C) ends the faint then.
 *
 * The comrade (`prepareFelyneComrade`, three calls of hook 8, all in
 * `game_task`; EU addresses):
 *
 * - The comrade's init gets the first Active comrade going on the quest from
 *   `record(save)` (EU 0x09A74148, its `jal` 0x09A741BC to 0x08857C38). We
 *   answer it with a copy of that record whose learned skills have the owned
 *   perks' bits ORed in.
 * - The comrade's attack asks `element(comrade, &type, &value)` (EU
 *   0x09A87C78, `jal` 0x09B9D1D8). Elemental Claws and Status Claws choose
 *   the skill bit, Partner in Arms writes the hunter's weapon's element or
 *   status. The weapon attribute getter is EBOOT 0x088DA398; the target and
 *   its hitzones are reached through the monster manager global (EU
 *   0x09C121B0) and the monsters' data chunks (EU 0x09BB89B0).
 * - The post-quest comrade update (EU 0x09C1F6B8, `jal` 0x09A61C54) trains
 *   the comrades at home. Drill Sergeant notes the XP and points, makes the
 *   call, adds what it gained again, and runs the game's level-ups (EU
 *   0x09C26390) and unlocks (EU 0x09C271A8) by level again.
 * - Rob 'em Blind's steal is rolled at the quest's end against two EBOOT
 *   tables of chances by Fondness tier (EU 0x0893162C and 0x08931644, the
 *   second 0x18 after the first); the blob writes them doubled for Cat
 *   Burglar, or back as the disc has them.
 *
 * The Kitchen (`prepareFelyneKitchen`, two calls of hook 8; EU addresses):
 *
 * - At a quest's end the game clears the meal (EU 0x09C1AE30, `jal`
 *   0x09A62080). Leftovers skips that once per meal.
 * - A working chef's meal XP is `xp(kitchen, chef, 10)` (EU 0x09C1C6D0,
 *   `jal` 0x09C1E4B8). Fast Learners asks for twice that.
 * - While `game_sub` is loaded the blob rewrites three tables: the
 *   ingredients on offer by the first chef's level (EU 0x09CCFA20), the
 *   gifts a chef picks from (EU 0x09CCF558) and the meals' boosts (EU
 *   0x09CCFA30). The meal menu (EU 0x09C1CB38) and its first two words tell
 *   that `game_sub` is the loaded overlay.
 *
 * The calls go after the Nerve calls (`perks.ts`), in the blob's order: the
 * first part's, then the comrade's, then the Kitchen's, each part's only when
 * its code was found. `rf_perks_felyne_site` is the first of them; a part
 * that isn't found sets its flag extern to 0.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment, findUnique, hiLo, jumpTarget, luiLwAddress, maskImmediates } from "./mips.js";

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/**
 * The meal's per-chef roll (EU 0x09C1DBA0), masked: the prologue, the five
 * result bytes cleared, then the first chef's record and type looked up.
 */
export const KITCHEN_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb30000, 0xafb20000, 0xafb10000, 0xafb00000, 0xa0800000, 0xa0800000,
  0xa0800000, 0xa0800000, 0xa0800000, 0x00809021, 0x00008821, 0x00008021, 0x02402021, 0x0c000000,
  0x02202821, 0x30440000, 0x24030000, 0x54830000, 0x26310000, 0x3c030000, 0x8c630000, 0x3c010000,
  0x34210000, 0x00701821, 0x00611821, 0x80650000,
];
/** The roll's `jal rand`, from the function's start. */
const KITCHEN_CALL = 0x138;
/** Words around it that pin the chance and the compare: chance < rand() % 10000 activates. */
const KITCHEN_WORDS = [
  [0x134, 0x24050001],
  [0x13c, 0x3053ffff],
  [0x140, 0x3045ffff],
  [0x14c, 0x3263ffff],
  [0x158, 0x0064182a],
  [0x15c, 0x14600004],
  [0x16c, 0xa06400d8],
] as const;

/** The comrade's attack refresh (EU 0x09A869C8), masked around its `jal has_skill(owner, 0xC0)`. */
export const COMRADE_ATTACK_SIGNATURE = [
  0x54620000, 0x8e240000, 0x82230000, 0x00031080, 0x00431021, 0x00021040, 0x02028021, 0x8e240000,
  0x0c000000, 0x24050000, 0x30430000, 0x24020000, 0x54620000, 0x8e240000, 0x26100000, 0x8e240000,
];
/** The comrade's defense refresh (EU 0x09A86C10), masked the same way for `has_skill(owner, 0xC1)`. */
export const COMRADE_DEFENSE_SIGNATURE = [
  0x00000000, 0x45020000, 0x8e240000, 0x7c041620, 0x18400000, 0x00000000, 0x26100000, 0x8e240000,
  0x0c000000, 0x24050000, 0x30430000, 0x24020000, 0x54620000, 0x8e240000, 0x26100000, 0x8e240000,
];
/** Where their `jal has_skill` is, in words from each window's start. */
const COMRADE_CALL = 8;
/** The skill each asks and the bonus its answer adds. */
const COMRADE = [
  { skill: 0x240500c0, bonus: 0x26100028 },
  { skill: 0x240500c1, bonus: 0x2610003c },
] as const;

/** The comrade faint's downed-motion check (EU 0x09A87118), masked around its `jal`. */
export const COMRADE_FAINT_SIGNATURE = [
  0x24030000, 0x54830000, 0x8fbf0000, 0x96040000, 0x24030000, 0x14830000, 0x00000000, 0x3c020000,
  0x44820000, 0x26040000, 0x0c000000, 0x00002821, 0x10400000, 0x00000000, 0xa2000000, 0xa2000000,
];
/** Where its `jal` is, in words from the window's start. */
const FAINT_CALL = 10;
/** The downed state, motion and the flags the game clears on the answer. */
const FAINT_WORDS = [
  [-44, 0x908415d0],
  [-28, 0x96040324],
  [-24, 0x2403044c],
  [0x10, 0xa20015cb],
  [0x14, 0xa20015d0],
] as const;

const masked = (words: readonly number[]) => words.map(maskImmediates);

/** The comrade's init record fetch (EU 0x09A7419C), masked. */
export const COMRADE_RECORD_SIGNATURE = masked([
  0x34840001, 0xae040410, 0x8c42c438, 0x90450028, 0x0e2373af, 0x8c64f0c4, 0xae021214, 0x3c02089d,
  0x0e215f0e, 0x8c44c438, 0x90430016, 0xa20311c0, 0x94430026, 0xae0311c4, 0x9043004c, 0x04600004,
]);
/** Its `jal` (EU 0x09A741BC), in words from the window's start. */
const COMRADE_RECORD_CALL = 8;
/**
 * The record load and the fields the init reads, from the `jal`. The load's
 * offset is the save pointer's low half, which differs by disc.
 */
const COMRADE_RECORD_PINS: readonly Pin[] = [
  [4, 0x8c440000, 0xffff0000],
  [8, 0x90430016],
  [0xc, 0xa20311c0],
  [0x10, 0x94430026],
  [0x14, 0xae0311c4],
];

/** The comrade's attack element call (EU 0x09B9D1B8), masked. */
export const COMRADE_ELEMENT_SIGNATURE = masked([
  0x00431021, 0x8c420000, 0x02002021, 0x27a5002e, 0xae220034, 0xae200038, 0x27a6002c, 0xa7a0002e,
  0x0e6a1f1e, 0xa7a0002c, 0x87a2002c, 0x5840001d, 0x9223000d, 0x97a3002e, 0x24020002, 0x10620007,
]);
/** Its `jal` (EU 0x09B9D1D8), in words from the window's start. */
const COMRADE_ELEMENT_CALL = 8;
/** The stack's type and value pointers, from the `jal`. */
const COMRADE_ELEMENT_PINS = [
  [-0x14, 0x27a5002e],
  [-8, 0x27a6002c],
  [4, 0xa7a0002c],
  [8, 0x87a2002c],
] as const;

/** `element(comrade, &type, &value)` (EU 0x09A87C78): the attack call's target, masked. */
export const COMRADE_ELEMENT_FUNCTION_SIGNATURE = masked([
  0x27bdffe0, 0xafbf001c, 0xafb10018, 0xafb00014, 0xe7b4000c, 0x00c08021, 0xa4a00000, 0x8c8611e0,
  0x00808821, 0x30c30400, 0x00002023, 0x00601823, 0x00831825, 0x24610000, 0x0001382b, 0x24030001,
]);
/** The comrade's skills and the type write, from that function's start. */
const COMRADE_ELEMENT_FUNCTION_PINS = [
  [0x1c, 0x8c8611e0],
  [0x4c, 0xa4a30000],
] as const;

/** The post-quest comrade update's call (EU 0x09A61C3C), masked. */
export const COMRADE_UPDATE_SIGNATURE = masked([
  0x1062000d, 0x00000000, 0x3c0209d0, 0x0e706b78, 0x8c44b898, 0x3c0209d0, 0x0e707dae, 0x8c44bbc8,
  0x3c0209d0, 0x0e70a2fa, 0x8c44bbf0, 0x3c02089d, 0x0e21550a, 0x8c44c438, 0x3c02089d, 0x8c42bbec,
]);
/** Its `jal` (EU 0x09A61C54), in words from the window's start. */
const COMRADE_UPDATE_CALL = 6;
/** The update's argument load (`lw $a0, lo(global)($v0)`, its offset by disc), from the `jal`. */
const COMRADE_UPDATE_PINS: readonly Pin[] = [[4, 0x8c440000, 0xffff0000]];

/** The update's body (EU 0x09C1F810), masked, found after its target. */
export const COMRADE_UPDATE_BODY_SIGNATURE = masked([
  0x54400006, 0x02002021, 0x0e7097ba, 0x02002021, 0x0e70994c, 0x02002021, 0x02002021, 0x0e7098e4,
  0x00000000, 0x0e709c6a, 0x02002021, 0x0e709f5a, 0x02002021, 0x0e70999e, 0x02002021, 0x8fbf000c,
]);
/** How far past the update's target its body is searched. */
const COMRADE_UPDATE_SEARCH = 0x400;
/** The body's `jal level_up` and `jal unlock`, in words. */
const COMRADE_LEVEL_UP_WORD = 7;
const COMRADE_UNLOCK_WORD = 9;

/** Rob 'em Blind's chance tables (EU 0x08873DA8), masked. */
export const ROB_SIGNATURE = masked([
  0x304200ff, 0x00021880, 0x00141040, 0xafa2003c, 0x3c020893, 0x2442162c, 0x00431021, 0xafa20038,
  0x3c020893, 0x24421644, 0x3c1109bc, 0x00431021, 0x0000a821, 0x00009821, 0x00009021, 0x263189b0,
]);

/** The swing builder's weapon getter call (EU 0x09B67F74), masked. */
export const WEAPON_SIGNATURE = masked([
  0x00a08021, 0xa4c00000, 0x00c09021, 0xa0e00000, 0x00e08821, 0x02002021, 0x0e2368e6, 0x00002821,
  0x7c021e20, 0x58600006, 0x02002021, 0x96420000, 0x34420010, 0xa6420000, 0xa2230000, 0x02002021,
]);
/** Its `jal` (EU 0x09B67F8C), in words from the window's start. */
const WEAPON_CALL = 6;
/** The kind (0) in its delay slot and the fire flag it sets after the answer. */
const WEAPON_PINS = [
  [4, 0x00002821],
  [0x18, 0x34420010],
] as const;

/** The comrade target resolve (EU 0x09A77E9C), masked: its monster manager global. */
export const MONSTERS_SIGNATURE = masked([
  0x3c0309c1, 0x8c6421b0, 0x86051218, 0x00003821, 0x00803021, 0x8cc31220, 0x50600009, 0x24e70001,
  0x846304ac, 0x14650005, 0x00000000, 0x00071880, 0x00641821, 0x10000006, 0x8c651220, 0x24e70001,
]);

/** The monsters' status init (EU 0x09ACC020), masked: their data chunks. */
export const CHUNKS_SIGNATURE = masked([
  0x908601e8, 0x3c0309bc, 0x246389b0, 0x000628c0, 0x00a62823, 0x00052880, 0x00a62821, 0x00052900,
  0x00652821, 0x84a3012e, 0xa483044a, 0x84a30124, 0xa4830444, 0x84a30138, 0xa4830450, 0x84a30110,
]);

/** The quest-end meal clear's call (EU 0x09A62060), masked. */
export const LEFTOVERS_SIGNATURE = masked([
  0x3c02089d, 0x8c44c438, 0x0e213eb1, 0x240500cc, 0x10000002, 0x00000000, 0xae200038, 0x3c0209d0,
  0x0e706b8c, 0x8c44b898, 0x3c02089d, 0x8c44c438, 0x0e213ebf, 0x240501ab, 0x3c02089d, 0x8c44c438,
]);
/** Its `jal` (EU 0x09A62080), in words from the window's start. */
const LEFTOVERS_CALL = 8;
/** The two kitchen-skill checks around it and the kitchen object load, from the window's start. */
const LEFTOVERS_PINS = [
  [0xc, 0x240500cc],
  [0x18, 0xae200038],
  [0x34, 0x240501ab],
] as const;

/** The meal clear's body (EU 0x09C1AE30), masked. */
export const KITCHEN_CLEAR_SIGNATURE = masked([
  0x3c03089d, 0x8c65c438, 0x3c010006, 0x342196f4, 0x00a13821, 0xa0e00246, 0xa0e00247, 0xa0e00248,
  0xa4e00244, 0xa0e00249, 0xa0e0024a, 0xa0e0024b, 0xa0e0024c, 0xa0e0024d, 0x3c04089d, 0xa0e0024e,
]);

/** A working chef's meal XP call (EU 0x09C1E498), masked. */
export const LEARNERS_SIGNATURE = masked([
  0x27b10030, 0x02e09021, 0x82440008, 0x24030003, 0x54830037, 0x26730001, 0x03c02021, 0x02602821,
  0x0e7071b4, 0x2406000a, 0x304400ff, 0x24030001, 0x54830022, 0x86430032, 0x3c0209b2, 0x8c442d70,
]);
/** Its `jal` (EU 0x09C1E4B8), in words from the window's start. */
const LEARNERS_CALL = 8;
/** The chef's state, the 10 XP, and the chef's Fondness after the call. */
const LEARNERS_PINS = [
  [8, 0x82440008],
  [0xc, 0x24030003],
  [0x24, 0x2406000a],
  [0x34, 0x86430032],
] as const;

/** The XP add's body (EU 0x09C1C6D0), masked: Fast Learners' target. */
export const LEARNERS_BODY_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x00a08821, 0x0e706d80, 0x00c08021, 0x0222102a,
  0x54400003, 0x001110c0, 0x1000007b, 0x00001021, 0x00511023, 0x00021900, 0x3c02089d, 0x8c42c438,
]);

/** The meal menu (EU 0x09C1CB38), masked: its first two words tell `game_sub` is loaded. */
export const KITCHEN_MENU_SIGNATURE = masked([
  0x27bdfe70, 0xafbf001c, 0xafb50018, 0xafb40014, 0xafb30010, 0xafb2000c, 0xafb10008, 0xafb00004,
  0x3c02089d, 0x8c45c438, 0x3c0309cd, 0x2463fa1f, 0x3c020007, 0x00a21021, 0x804296ff, 0x00621021,
]);

/** The meals' boosts (EU 0x09C1D978), masked: words 12/13 give the table. */
export const KITCHEN_MEALS_SIGNATURE = masked([
  0x3c03089d, 0x8c63c438, 0x3c010006, 0x8c860080, 0x8c8500d0, 0x342196f4, 0x00612021, 0x000618c0,
  0x00663023, 0x00061880, 0x00661823, 0x000330c0, 0x3c0309cd, 0x2463fa30, 0x00663021, 0x00051840,
]);

/** The gift picker (EU 0x09C1C3D8), masked: words 10 and 12 give the table. */
export const KITCHEN_GIFTS_SIGNATURE = masked([
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x00a08821, 0x0e706d80, 0x00c08021, 0x0222102a,
  0x54400004, 0x001110c0, 0x3c0209cd, 0x10000039, 0x2442f558, 0x00511023, 0x00021900, 0x3c02089d,
  0x8c42c438, 0x3c010006, 0x3c0409cd, 0x00431021, 0x342196fc, 0x00411021, 0x80450006, 0x8043000d,
]);

/** The dishes' table sizes, from `blob/perks-felyne.c`. */
const PANTRY_BYTES = 9;
const FULL_PANTRY = 16;
const GIFTS_BYTES = 12 * 64;
const MEAL_TIERS = 5;
const MEALS = 28;
const MEAL_SIZE = 6;
const MEAL_TYPES = 9;

/** A word at an offset, and the bits of it that must match (all of them by default). */
type Pin = readonly [offset: number, word: number, mask?: number];

/** Whether the words at `at + offset` are the pins. */
function pins(buf: Buffer, at: number, words: readonly Pin[]): boolean {
  return words.every(
    ([offset, w, mask = 0xffffffff]) => (word(buf, at + offset) & mask) >>> 0 === (w & mask) >>> 0,
  );
}

/** A `lui` + `addiu` pair's address, or null if they aren't one. */
function tableAt(buf: Buffer, at: number, high: number, low: number): number | null {
  const hi = word(buf, at + high * 4);
  const lo = word(buf, at + low * 4);
  if (hi >>> 26 !== 0x0f || lo >>> 26 !== 0x09) return null;
  return hiLo(hi, lo);
}

/** `size` bytes at `vaddr` in a loaded overlay, or null if they aren't all there. */
function bytesAt(buf: Buffer, base: number, vaddr: number, size: number): Buffer | null {
  const offset = vaddr - base;
  if (offset < 0 || offset + size > buf.length) return null;
  return Buffer.from(buf.subarray(offset, offset + size));
}

export interface Felyne {
  externs: Record<string, number>;
  /** Its calls of hook 8: the Kitchen roll's rand(), then attack, defense and the faint check. */
  calls: HookCall[];
}

/** The Felyne track's calls, or why they can't be found on this disc. */
export function prepareFelyne(
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  hasSkill: number,
): Felyne | string {
  const sub = gameSub.ovl.reader.buf;
  const subBase = gameSub.ovl.loadBase;
  const subAt = (vaddr: number) => vaddr - subBase;
  const [meal] = findUnique(
    sub,
    { offset: 0, vaddr: subBase, size: sub.length },
    [KITCHEN_SIGNATURE],
    maskImmediates,
  );
  if (meal == null) return "this game's Kitchen roll doesn't match";
  const mealAt = subAt(meal);
  if (KITCHEN_WORDS.some(([offset, w]) => word(sub, mealAt + offset) !== w)) {
    return "this game's Kitchen roll doesn't match";
  }
  const roll = word(sub, mealAt + KITCHEN_CALL);
  if (roll >>> 26 !== 0x03) return "this game's Kitchen roll doesn't match";
  const rand = jumpTarget(roll, meal + KITCHEN_CALL);

  const task = gameTask.ovl.reader.buf;
  const taskBase = gameTask.ovl.loadBase;
  const taskAt = (vaddr: number) => vaddr - taskBase;
  const [attack, defense, faint] = findUnique(
    task,
    { offset: 0, vaddr: taskBase, size: task.length },
    [COMRADE_ATTACK_SIGNATURE, COMRADE_DEFENSE_SIGNATURE, COMRADE_FAINT_SIGNATURE],
    maskImmediates,
  );
  const mismatch = "this game's comrade code doesn't match";
  if (attack == null || defense == null || faint == null) return mismatch;
  const comradeCalls: HookCall[] = [];
  for (const [k, window] of [attack, defense].entries()) {
    const call = window + COMRADE_CALL * 4;
    const at = taskAt(call);
    if (word(task, at) >>> 26 !== 0x03) return mismatch;
    if (jumpTarget(word(task, at), call) !== hasSkill) return mismatch;
    if (word(task, at + 4) !== COMRADE[k]!.skill) return mismatch;
    if (word(task, at + 0x18) !== COMRADE[k]!.bonus) return mismatch;
    comradeCalls.push({ call, target: hasSkill, overlay: gameTask });
  }
  const faintCall = faint + FAINT_CALL * 4;
  const faintAt = taskAt(faintCall);
  if (word(task, faintAt) >>> 26 !== 0x03) return mismatch;
  if (FAINT_WORDS.some(([offset, w]) => word(task, faintAt + offset) !== w)) return mismatch;
  const faintTarget = jumpTarget(word(task, faintAt), faintCall);

  return {
    externs: {},
    calls: [
      { call: meal + KITCHEN_CALL, target: rand, overlay: gameSub },
      ...comradeCalls,
      { call: faintCall, target: faintTarget, overlay: gameTask },
    ],
  };
}

export interface FelyneComrade {
  externs: Record<string, number>;
  /** Its calls of hook 8: the record fetch, the element call and the post-quest update. */
  calls: HookCall[];
  /** Rob 'em Blind's chances as the disc has them (`rf_felyne_rob_disc`). */
  data: Record<string, Buffer>;
}

/** The comrade's flag and addresses as on a disc where its code wasn't found. */
export const FELYNE_COMRADE_OFF: Record<string, number> = {
  rf_felyne_comrade: 0,
  rf_felyne_rob: 0,
  rf_felyne_weapon: 0,
  rf_felyne_level_up: 0,
  rf_felyne_unlock: 0,
  rf_felyne_monsters: 0,
  rf_felyne_chunks: 0,
};

/** The comrade's calls, addresses and tables, or why they can't be found on this disc. */
export function prepareFelyneComrade(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): FelyneComrade | string {
  const mismatch = "this game's comrade code doesn't match";
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";

  const task = gameTask.ovl.reader.buf;
  const taskBase = gameTask.ovl.loadBase;
  const [record, element, update, elementFunction, weapon, monsters, chunks] = findUnique(
    task,
    { offset: 0, vaddr: taskBase, size: task.length },
    [
      COMRADE_RECORD_SIGNATURE,
      COMRADE_ELEMENT_SIGNATURE,
      COMRADE_UPDATE_SIGNATURE,
      COMRADE_ELEMENT_FUNCTION_SIGNATURE,
      WEAPON_SIGNATURE,
      MONSTERS_SIGNATURE,
      CHUNKS_SIGNATURE,
    ],
    maskImmediates,
  );
  if (
    record == null ||
    element == null ||
    update == null ||
    elementFunction == null ||
    weapon == null ||
    monsters == null ||
    chunks == null
  ) {
    return mismatch;
  }

  const recordCall = record + COMRADE_RECORD_CALL * 4;
  const recordAt = recordCall - taskBase;
  if (word(task, recordAt) >>> 26 !== 0x03) return mismatch;
  if (!pins(task, recordAt, COMRADE_RECORD_PINS)) return mismatch;
  const recordTarget = jumpTarget(word(task, recordAt), recordCall);

  const elementCall = element + COMRADE_ELEMENT_CALL * 4;
  const elementAt = elementCall - taskBase;
  if (word(task, elementAt) >>> 26 !== 0x03) return mismatch;
  if (!pins(task, elementAt, COMRADE_ELEMENT_PINS)) return mismatch;
  if (jumpTarget(word(task, elementAt), elementCall) !== elementFunction) return mismatch;
  if (!pins(task, elementFunction - taskBase, COMRADE_ELEMENT_FUNCTION_PINS)) return mismatch;

  const updateCall = update + COMRADE_UPDATE_CALL * 4;
  const updateAt = updateCall - taskBase;
  if (word(task, updateAt) >>> 26 !== 0x03) return mismatch;
  if (!pins(task, updateAt, COMRADE_UPDATE_PINS)) return mismatch;
  const updateTarget = jumpTarget(word(task, updateAt), updateCall);
  const sub = gameSub.ovl.reader.buf;
  const subBase = gameSub.ovl.loadBase;
  const updateInSub = updateTarget - subBase;
  if (updateInSub < 0 || updateInSub + COMRADE_UPDATE_SEARCH > sub.length) return mismatch;
  const [body] = findUnique(
    sub,
    { offset: updateInSub, vaddr: updateTarget, size: COMRADE_UPDATE_SEARCH },
    [COMRADE_UPDATE_BODY_SIGNATURE],
    maskImmediates,
  );
  if (body == null) return mismatch;
  const levelUpCall = body + COMRADE_LEVEL_UP_WORD * 4;
  const unlockCall = body + COMRADE_UNLOCK_WORD * 4;
  const levelUp = jumpTarget(word(sub, levelUpCall - subBase), levelUpCall);
  const unlock = jumpTarget(word(sub, unlockCall - subBase), unlockCall);

  const weaponCall = weapon + WEAPON_CALL * 4;
  const weaponAt = weaponCall - taskBase;
  if (word(task, weaponAt) >>> 26 !== 0x03) return mismatch;
  if (!pins(task, weaponAt, WEAPON_PINS)) return mismatch;
  const weaponTarget = jumpTarget(word(task, weaponAt), weaponCall);

  const monstersAt = monsters - taskBase;
  const monstersHi = word(task, monstersAt);
  const monstersLo = word(task, monstersAt + 4);
  if (monstersHi >>> 26 !== 0x0f || monstersLo >>> 26 !== 0x23) return mismatch;
  const monstersGlobal = luiLwAddress(monstersHi, monstersLo);

  const chunksAt = chunks - taskBase;
  const chunksAddress = tableAt(task, chunksAt, 1, 2);
  if (chunksAddress == null) return mismatch;

  const [rob] = findUnique(vanillaEboot, segment, [ROB_SIGNATURE], maskImmediates);
  if (rob == null) return mismatch;
  const robAt = rob - segment.vaddr + segment.offset;
  const robTable = tableAt(vanillaEboot, robAt, 4, 5);
  const robSecond = tableAt(vanillaEboot, robAt, 8, 9);
  if (robTable == null || robSecond == null || robSecond !== (robTable + 0x18) >>> 0) {
    return mismatch;
  }
  if (robTable < segment.vaddr || robTable + 0x30 > segment.vaddr + segment.size) {
    return mismatch;
  }
  const robFile = segment.offset + (robTable - segment.vaddr);
  const robDisc = Buffer.from(vanillaEboot.subarray(robFile, robFile + 0x30));

  return {
    externs: {
      rf_felyne_comrade: 1,
      rf_felyne_rob: robTable,
      rf_felyne_weapon: weaponTarget,
      rf_felyne_level_up: levelUp,
      rf_felyne_unlock: unlock,
      rf_felyne_monsters: monstersGlobal,
      rf_felyne_chunks: chunksAddress,
    },
    calls: [
      { call: recordCall, target: recordTarget, overlay: gameTask },
      { call: elementCall, target: elementFunction, overlay: gameTask },
      { call: updateCall, target: updateTarget, overlay: gameTask },
    ],
    data: { rf_felyne_rob_disc: robDisc },
  };
}

export interface FelyneKitchen {
  externs: Record<string, number>;
  /** Its calls of hook 8: the meal clear, then a working chef's meal XP. */
  calls: HookCall[];
  /** The pantry, gifts and meals as the disc has them. */
  data: Record<string, Buffer>;
}

/** The Kitchen's flag and addresses as on a disc where its code wasn't found. */
export const FELYNE_KITCHEN_OFF: Record<string, number> = {
  rf_felyne_kitchen: 0,
  rf_kitchen_menu: 0,
  rf_kitchen_menu_0: 0,
  rf_kitchen_menu_1: 0,
  rf_kitchen_pantry: 0,
  rf_kitchen_gifts: 0,
  rf_kitchen_meals: 0,
};

/** The Kitchen's calls, addresses and tables, or why they can't be found on this disc. */
export function prepareFelyneKitchen(
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): FelyneKitchen | string {
  const mismatch = "this game's Kitchen code doesn't match";

  const task = gameTask.ovl.reader.buf;
  const taskBase = gameTask.ovl.loadBase;
  const [leftovers] = findUnique(
    task,
    { offset: 0, vaddr: taskBase, size: task.length },
    [LEFTOVERS_SIGNATURE],
    maskImmediates,
  );
  if (leftovers == null) return mismatch;

  const sub = gameSub.ovl.reader.buf;
  const subBase = gameSub.ovl.loadBase;
  const [learners, clear, body, menu, meals, gifts] = findUnique(
    sub,
    { offset: 0, vaddr: subBase, size: sub.length },
    [
      LEARNERS_SIGNATURE,
      KITCHEN_CLEAR_SIGNATURE,
      LEARNERS_BODY_SIGNATURE,
      KITCHEN_MENU_SIGNATURE,
      KITCHEN_MEALS_SIGNATURE,
      KITCHEN_GIFTS_SIGNATURE,
    ],
    maskImmediates,
  );
  if (
    learners == null ||
    clear == null ||
    body == null ||
    menu == null ||
    meals == null ||
    gifts == null
  ) {
    return mismatch;
  }

  const leftoversCall = leftovers + LEFTOVERS_CALL * 4;
  const leftoversAt = leftoversCall - taskBase;
  if (word(task, leftoversAt) >>> 26 !== 0x03) return mismatch;
  if (!pins(task, leftovers - taskBase, LEFTOVERS_PINS)) return mismatch;
  const clearTarget = jumpTarget(word(task, leftoversAt), leftoversCall);
  if (clearTarget !== clear) return mismatch;

  const learnersCall = learners + LEARNERS_CALL * 4;
  const learnersAt = learnersCall - subBase;
  if (word(sub, learnersAt) >>> 26 !== 0x03) return mismatch;
  if (!pins(sub, learners - subBase, LEARNERS_PINS)) return mismatch;
  const xpTarget = jumpTarget(word(sub, learnersAt), learnersCall);
  if (xpTarget !== body) return mismatch;

  const menuAt = menu - subBase;
  const pantryTable = tableAt(sub, menuAt, 10, 11);
  if (pantryTable == null) return mismatch;
  if ((word(sub, menuAt + 14 * 4) & 0xffff) !== 0x96ff) return mismatch;
  const pantry = (pantryTable + 1) >>> 0;
  const mealsAddress = tableAt(sub, meals - subBase, 12, 13);
  const giftsAddress = tableAt(sub, gifts - subBase, 10, 12);
  if (mealsAddress == null || giftsAddress == null) return mismatch;

  const pantryDisc = bytesAt(sub, subBase, pantry, PANTRY_BYTES);
  const giftsDisc = bytesAt(sub, subBase, giftsAddress, GIFTS_BYTES);
  const mealsDisc = bytesAt(sub, subBase, mealsAddress, MEAL_TIERS * MEALS * MEAL_SIZE);
  if (!pantryDisc || !giftsDisc || !mealsDisc) return mismatch;
  for (let k = 1; k < pantryDisc.length; k++) {
    if (pantryDisc[k]! <= pantryDisc[k - 1]!) return mismatch;
  }
  if (pantryDisc[PANTRY_BYTES - 1] !== FULL_PANTRY) return mismatch;
  for (let k = 0; k < MEAL_TIERS * MEALS; k++) {
    if (mealsDisc[k * MEAL_SIZE]! > MEAL_TYPES || mealsDisc[k * MEAL_SIZE + 2]! > MEAL_TYPES) {
      return mismatch;
    }
  }

  return {
    externs: {
      rf_felyne_kitchen: 1,
      rf_kitchen_menu: menu,
      rf_kitchen_menu_0: word(sub, menuAt),
      rf_kitchen_menu_1: word(sub, menuAt + 4),
      rf_kitchen_pantry: pantry,
      rf_kitchen_gifts: giftsAddress,
      rf_kitchen_meals: mealsAddress,
    },
    calls: [
      { call: leftoversCall, target: clearTarget, overlay: gameTask },
      { call: learnersCall, target: xpTarget, overlay: gameSub },
    ],
    data: {
      rf_kitchen_pantry_disc: pantryDisc,
      rf_kitchen_gifts_disc: giftsDisc,
      rf_kitchen_meals_disc: mealsDisc,
    },
  };
}
