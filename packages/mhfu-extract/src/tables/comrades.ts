/**
 * The Felyne Comrades' tables: their 36 Comrade Skills (cost, menu order and
 * what unlocks each), their 20 levels, the Comrade Board's training and the
 * attack preference each temperament gives. Read on the EU disc, where
 * `game_sub.ovl` loads at `0x09C19000`; the addresses below are EU.
 *
 * A Comrade's save record is the 0x70-byte Felyne record the Felyne Chefs
 * use too, 13 of them at `0x69BEC` from the game's save object (the first
 * three are the Active Roster): +0x16 level - 1, +0x18/+0x1C attack and
 * defence (floats), +0x26 experience (u16, up to 10000), +0x28 health,
 * +0x2A Fondness (s16, up to 7000), +0x2C slash (0) or strike (1), +0x30
 * Comrade Points (u32, up to 9999), +0x34 the skills learned and +0x3C the
 * skills unlocked (u64 bit masks, bit n skill n), +0x4B temperament, +0x4C
 * and +0x4D the attack and defence training has added (together up to 200).
 *
 * In `game_sub.ovl`:
 *
 * - Skill costs: `SKILL_COSTS_EU`, a byte per skill. Learning takes the
 *   points; unlearning gives half back (`0x09C22128`).
 * - The skill menu's order: `MENU_ORDER_EU`, 36 skill numbers, six to a
 *   page row (`0x09C22074`).
 * - Levels: `LEVELS_EU`, 20 rows of `{ u16 xp, u8 attack, u8 defense, u8
 *   health, u8 _ }`. A Comrade below level 20 whose experience reaches its
 *   row's `xp` goes up a level and takes the next row's stats: attack +10,
 *   defence +10, health +100 (`0x09C26390`, after every quest).
 * - Training: `TRAINING_EU`, six pointers, one per regimen in the order the
 *   save keeps a slot's choice (0 Rest, 1 Hand-to-Hand, 2 Dumbbells, 3
 *   Sit-Ups, 4 Forms, 5 Meditation). Each points at outcomes `{ u8 chance,
 *   s8 attack, s8 defense, u8 xp, u8 fondness, u8 points }` whose chances
 *   make 100%; one is rolled (`rand() % 100`) for each Active Comrade
 *   after a quest (`0x09C25EE8`). Forms past 200 trained attack and defence
 *   rolls `FORMS_CAPPED_EU` instead. The experience, Fondness and points
 *   are multiplied by 1, 2, 2.5 or 3 for each Active Comrade at full
 *   Fondness (`0x09C264A8`).
 * - Unlocks, two routines (run here with the interpreter in `monsters/mips.ts`):
 *   `UNLOCK_BY_LEVEL_EU` (`0x09C271A8`, after every quest) unlocks skills
 *   by the Comrade's level or Fondness, the Dragon element also by a
 *   downloadable gift's flag (bit 26 of `0x6ADF8` from the save object);
 *   `UNLOCK_BY_MONSTER_EU` (`0x09C26AE0`, called by the EBOOT as a quest
 *   ends with a Comrade along) unlocks skills for each monster slain or
 *   captured on that quest, from the quest's record (`*0x08A62C7C`: kills
 *   at +0x29C, captures at +0x350, a u16 per monster ID).
 *
 * In the EBOOT: `ATTACK_PREFS_EU`, the attack preference ("Bombs Only" …
 * "Doesn't Atk") each of the 16 temperaments has, as the status screen
 * shows it (`0x08833F1C`).
 */
import type { BinaryReader } from "../binary/reader.js";
import { Cpu, Memory, StepLimitError } from "../monsters/mips.js";

/** Where `game_sub.ovl` loads on the EU disc. */
export const GAME_SUB_BASE_EU = 0x09c19000;
/** File offsets in `game_sub.ovl`. */
export const SKILL_COSTS_EU = 0xb7110;
export const FORMS_CAPPED_EU = 0xb71a0;
export const TRAINING_EU = 0xb71c8;
export const LEVELS_EU = 0xb71e0;
export const MENU_ORDER_EU = 0xb7258;
/** Routine addresses in `game_sub.ovl`. */
export const UNLOCK_BY_LEVEL_EU = 0x09c271a8;
export const UNLOCK_BY_MONSTER_EU = 0x09c26ae0;
/** In the EBOOT: 16 s16, one per temperament. */
export const ATTACK_PREFS_EU = 0x089387bc;
/** EBOOT vaddr of file offset 0. */
export const EBOOT_BASE = 0x08801a4c;

export const SKILL_COUNT = 36;
export const LEVEL_COUNT = 20;
export const LEVEL_SIZE = 6;
export const TRAINING_COUNT = 6;
export const OUTCOME_SIZE = 6;
export const TEMPERAMENT_COUNT = 16;
export const ATTACK_PREF_COUNT = 6;
/** Monster IDs in the quest record's kill and capture tables. */
export const MONSTER_SLOTS = 90;
export const MAX_FONDNESS = 7000;
/** Training keeps attack and defence together at most this much: past it, a gain in one is taken from the other. */
export const TRAINING_CAP = 200;

/** What the save object pointer, the records and the quest record sit at in the interpreter's memory. */
const SAVE_POINTER = 0x089cc438;
const QUEST_POINTER = 0x08a62c7c;
const SAVE = 0x09000000;
const QUEST = 0x09200000;
const COMRADES = 0x69bec;
const GIFT_FLAGS = 0x6adf8;
/** The downloadable gift's bit in `GIFT_FLAGS`, set by download_task. */
const DRAGON_GIFT = 1 << 26;
const QUEST_KILLS = 0x29c;
const QUEST_CAPTURES = QUEST_KILLS + MONSTER_SLOTS * 2;
/** The routines' stack, and where they return to (no code is there). */
const STACK = 0x0a000000;
const STACK_SIZE = 0x1000;
const RETURN = 0x0bfffff0;

export const TRAININGS = [
  "rest",
  "hand_to_hand",
  "dumbbells",
  "sit_ups",
  "forms",
  "meditation",
] as const;
export type Training = (typeof TRAININGS)[number];

export interface TrainingOutcome {
  /** Percent. */
  chance: number;
  attack: number;
  defense: number;
  xp: number;
  fondness: number;
  points: number;
}

/** What unlocks a skill; a skill can have several ways. */
export type SkillUnlock =
  | { kind: "start" }
  | { kind: "level"; level: number }
  | { kind: "fondness"; fondness: number }
  | { kind: "gift" }
  /** Slaying or capturing any of `monsters` (monster IDs) on a quest with the Comrade along. */
  | { kind: "monster"; monsters: number[] };

export interface ComradeTables {
  /** Per skill. */
  costs: number[];
  /** Skill numbers in the Comrade Board's order. */
  menuOrder: number[];
  /** Per skill: the ways it unlocks. */
  unlocks: SkillUnlock[][];
  /** Per level - 1: the experience to reach the next level (0 at level 20) and the level's stats. */
  levels: { xp: number; attack: number; defense: number; health: number }[];
  /** Per regimen (`TRAININGS`). */
  training: TrainingOutcome[][];
  /** Forms' outcomes past the training cap. */
  formsCapped: TrainingOutcome[];
  /** Per temperament: its attack preference, 0-5. */
  attackPrefs: number[];
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const fits = (reader: BinaryReader, at: number, size: number) =>
  at >= 0 && at + size <= reader.length;

/**
 * Outcomes from `at` until their chances make 100% (the game stops at the
 * roll's, so a list needn't end in a zero row: Forms' capped list runs into
 * Meditation's); null if they never do.
 */
function readOutcomes(reader: BinaryReader, at: number): TrainingOutcome[] | null {
  const out: TrainingOutcome[] = [];
  let total = 0;
  for (let row = at; total < 100 && fits(reader, row, OUTCOME_SIZE); row += OUTCOME_SIZE) {
    const chance = reader.u8(row);
    if (chance === 0) return null;
    total += chance;
    out.push({
      chance,
      attack: reader.s8(row + 1),
      defense: reader.s8(row + 2),
      xp: reader.u8(row + 3),
      fondness: reader.u8(row + 4),
      points: reader.u8(row + 5),
    });
  }
  return total === 100 ? out : null;
}

/** Bits as skill numbers. */
const skillsIn = (low: number, high: number) =>
  range(SKILL_COUNT).filter((n) => (n < 32 ? (low >>> n) & 1 : (high >>> (n - 32)) & 1));

/**
 * Runs the unlock routines against `game_sub.ovl` with a blank save and
 * quest record: `unlocked(routine, setup)` gives the unlocked-skill mask a
 * routine leaves on comrade 0 after `setup` writes to that memory. Every
 * run starts from the same blank memory.
 */
function unlockRunner(overlay: Buffer) {
  const memory = new Memory();
  memory.add(GAME_SUB_BASE_EU, Uint8Array.from(overlay));
  memory.add(SAVE, new Uint8Array(GIFT_FLAGS + 4));
  memory.add(QUEST, new Uint8Array(QUEST_CAPTURES + MONSTER_SLOTS * 2));
  memory.add(SAVE_POINTER, new Uint8Array(4));
  memory.add(QUEST_POINTER, new Uint8Array(4));
  memory.add(STACK, new Uint8Array(STACK_SIZE));
  memory.w32(SAVE_POINTER, SAVE);
  memory.w32(QUEST_POINTER, QUEST);
  memory.mark();
  const cpu = new Cpu(memory);
  const comrade = SAVE + COMRADES;
  return (routine: number, setup: (m: Memory, comrade: number) => void): number[] => {
    setup(memory, comrade);
    cpu.r.fill(0);
    cpu.r[4] = 0;
    cpu.r[5] = comrade;
    cpu.r[29] = STACK + STACK_SIZE - 0x10;
    cpu.r[31] = RETURN;
    cpu.run(routine, RETURN, 100_000);
    const mask = skillsIn(memory.u32(comrade + 0x3c), memory.u32(comrade + 0x40));
    memory.rollback();
    return mask;
  };
}

/** Each skill's ways to unlock, from running the two unlock routines. */
function readUnlocks(overlay: Buffer): SkillUnlock[][] | null {
  const unlocks: SkillUnlock[][] = range(SKILL_COUNT).map(() => []);
  const unlockedAfter = unlockRunner(overlay);
  const byLevel = (level: number, fondness = 0, gift = 0) =>
    unlockedAfter(UNLOCK_BY_LEVEL_EU, (m, c) => {
      m.w8(c + 0x16, level - 1);
      m.w16(c + 0x2a, fondness);
      m.w32(SAVE + GIFT_FLAGS, gift);
    });

  const start = new Set(byLevel(1));
  for (const n of start) unlocks[n]!.push({ kind: "start" });
  let seen = new Set(start);
  for (let level = 2; level <= LEVEL_COUNT; level++) {
    const unlocked = byLevel(level);
    for (const n of unlocked) {
      if (!seen.has(n)) unlocks[n]!.push({ kind: "level", level });
    }
    seen = new Set([...seen, ...unlocked]);
  }
  // Fondness: the least that unlocks each skill a level-1 Comrade doesn't have.
  for (const n of byLevel(1, MAX_FONDNESS)) {
    if (start.has(n)) continue;
    let lo = 0;
    let hi = MAX_FONDNESS;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (byLevel(1, mid).includes(n)) hi = mid;
      else lo = mid + 1;
    }
    unlocks[n]!.push({ kind: "fondness", fondness: lo });
  }
  for (const n of byLevel(1, 0, DRAGON_GIFT)) {
    if (!start.has(n)) unlocks[n]!.push({ kind: "gift" });
  }

  for (let id = 0; id < MONSTER_SLOTS; id++) {
    const killed = unlockedAfter(UNLOCK_BY_MONSTER_EU, (m) =>
      m.w16(QUEST + QUEST_KILLS + id * 2, 1),
    );
    const captured = unlockedAfter(UNLOCK_BY_MONSTER_EU, (m) =>
      m.w16(QUEST + QUEST_CAPTURES + id * 2, 1),
    );
    // A slay and a capture count the same.
    if (killed.join() !== captured.join()) return null;
    for (const n of killed) {
      const u = unlocks[n]!.find((x) => x.kind === "monster");
      if (u?.kind === "monster") u.monsters.push(id);
      else unlocks[n]!.push({ kind: "monster", monsters: [id] });
    }
  }
  return unlocks;
}

/**
 * The Comrades' tables from `game_sub.ovl` and the EBOOT (their readers,
 * file offsets), or null if they aren't laid out as on the EU disc.
 */
export function readComradeTables(
  gameSub: BinaryReader,
  eboot: BinaryReader,
): ComradeTables | null {
  if (!fits(gameSub, SKILL_COSTS_EU, SKILL_COUNT) || !fits(gameSub, MENU_ORDER_EU, SKILL_COUNT))
    return null;
  const costs = range(SKILL_COUNT).map((n) => gameSub.u8(SKILL_COSTS_EU + n));
  if (costs.some((c) => c === 0 || c % 5 !== 0)) return null;
  const menuOrder = range(SKILL_COUNT).map((i) => gameSub.u8(MENU_ORDER_EU + i));
  if (new Set(menuOrder).size !== SKILL_COUNT || menuOrder.some((n) => n >= SKILL_COUNT))
    return null;

  if (!fits(gameSub, LEVELS_EU, LEVEL_COUNT * LEVEL_SIZE)) return null;
  const levels = range(LEVEL_COUNT).map((i) => {
    const row = LEVELS_EU + i * LEVEL_SIZE;
    return {
      xp: gameSub.u16(row),
      attack: gameSub.u8(row + 2),
      defense: gameSub.u8(row + 3),
      health: gameSub.u8(row + 4),
      index: gameSub.u8(row + 5),
    };
  });
  // Each row names its own level; experience rises to the last, which is 0.
  if (levels.some((l, i) => l.index !== i)) return null;
  if (levels.at(-1)!.xp !== 0 || levels.slice(1, -1).some((l, i) => l.xp <= levels[i]!.xp))
    return null;

  if (!fits(gameSub, TRAINING_EU, TRAINING_COUNT * 4)) return null;
  const training: TrainingOutcome[][] = [];
  for (let t = 0; t < TRAINING_COUNT; t++) {
    const outcomes = readOutcomes(gameSub, gameSub.u32(TRAINING_EU + t * 4) - GAME_SUB_BASE_EU);
    if (!outcomes) return null;
    training.push(outcomes);
  }
  const formsCapped = readOutcomes(gameSub, FORMS_CAPPED_EU);
  if (!formsCapped) return null;

  const prefs = ATTACK_PREFS_EU - EBOOT_BASE;
  if (!fits(eboot, prefs, TEMPERAMENT_COUNT * 2)) return null;
  const attackPrefs = range(TEMPERAMENT_COUNT).map((i) => eboot.s16(prefs + i * 2));
  if (attackPrefs.some((p) => p < 0 || p >= ATTACK_PREF_COUNT)) return null;

  let unlocks: SkillUnlock[][] | null;
  try {
    unlocks = readUnlocks(gameSub.buf);
  } catch (error) {
    if (error instanceof StepLimitError) return null;
    throw error;
  }
  // Every skill unlocks some way.
  if (!unlocks || unlocks.some((u) => u.length === 0)) return null;

  return {
    costs,
    menuOrder,
    unlocks,
    levels: levels.map(({ xp, attack, defense, health }) => ({ xp, attack, defense, health })),
    training,
    formsCapped,
    attackPrefs,
  };
}
