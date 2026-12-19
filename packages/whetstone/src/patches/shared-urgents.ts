/**
 * Shared Urgent Quests (`quests.sharedUrgents`): a Guild Urgent Quest cleared
 * as another hunter's guest counts for you too, once your own Guild board
 * would show it. The blob code is `blob/shared-urgents.c`, on one call of hook 8;
 * this finds it, and what the blob reads, per disc.
 *
 * What the game does (EBOOT, EU addresses):
 *
 * - At a quest's clear, one routine marks the quest cleared in the save:
 *   `set_cleared(save, id)` (EU 0x0884FE10, just before `quest_cleared`,
 *   `perks-gates.ts`) sets its bit at `+0x4428`, the ID the save's `+0x6AF12`
 *   (EU 0x088751CC).
 * - With other hunters (bit 0 of a session word, EU `*0x08A631A0 +
 *   0xF7A57C`), it first asks `urgent(id)` (EU 0x08874190), whether the
 *   quest is one of the Guild's 11 Urgent Quests (a list ending in -1, EU
 *   0x089A8564: 1104, 1201, 1218, 2120, 2201, 3009, 3103, 3228, 2225, 2226,
 *   3233). For one of them it asks `posted(end)` (EU 0x0887CA08), 1 for the
 *   hunter who posted the quest (`*0x09A0B544 + 0x12D6`), and leaves the bit
 *   alone for the others (its `beqz` skips set_cleared() and nothing else):
 *   a guest's clear of an Urgent Quest isn't kept, so its Hunter Rank doesn't
 *   rise. Solo, every clear is kept. `posted()`'s two
 *   other callers are the posting hunter's reward money; they're left alone.
 * - The Guild board (`lobby_task`, EU 0x09A899A0 on) shows one Urgent Quest,
 *   by its level: the save's cached HR index (`+0x44BC`, the HR routine's
 *   0-8) + 2, through a jump table (EU 0x09B0EA40): 1104 at level 2, 1201,
 *   1218, 2120, 2201, then at level 7 2225, 2226 once 2225 is cleared and
 *   3009 once both are, then 3103, 3228 and 3233 at 10. It shows it once
 *   the level's key quests are cleared (EU 0x09A89F50).
 * - Those key quests are an EBOOT table of eleven pointers, by level (EU
 *   0x089B1EE8; the Village's, EU 0x089B1F14, follows it), each list ending
 *   in 0. `keys_cleared(hub, level)` (`game_sub`, EU 0x09C1A820) reads the
 *   same tables; its two `lui`/`addiu` pairs are where they're found.
 *
 * Hook 8 takes the `posted()` call: the blob answers 1 where the game would,
 * and also when the hunter's own board would show the quest.
 */
import { decodeObjects } from "../blob/link.js";
import { SHARED_URGENTS_OBJECTS } from "../blob/shared-urgents-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall, LoaderFeature } from "../mods.js";
import { prepareGates } from "./perks-gates.js";
import {
  branchTarget,
  codeSegment,
  codeWordsOr0,
  jumpTarget,
  op,
  segmentWordsOr0,
} from "./mips.js";

/**
 * The clear's two questions and the bit: `jal urgent; move $a0, $s0; andi
 * $v1, $v0, 0xff; li $v0, 1; bne $v1, $v0, +5; nop; jal posted; move $a0,
 * $s0; beqz $v0, …; nop; lui $v0; lw $a0, save($v0); lui $v0, 7; addu $v0,
 * $a0, $v0; jal set_cleared; lhu $a1, -0x50EE($v0)`. Null: a `jal`, or a
 * word whose immediate differs between discs.
 */
const CLEAR_WORDS = [
  null,
  0x02002021,
  0x304300ff,
  0x24020001,
  0x14620005,
  0,
  null,
  0x02002021,
  null,
  0,
  null,
  null,
  0x3c020007,
  0x00821021,
  null,
  0x9445af12,
] as const;
const URGENT_AT = 0;
const POSTED_AT = 6;
const SET_AT = 14;
/** The `beqz $v0` after posted(), and the `b; nop` after set_cleared(). */
const SKIP_AT = 8;
const AFTER_AT = 16;
const BEQZ_V0 = 0x1040;
const B = 0x1000;
/** `set_cleared`'s read, or and write of the bit: `lw $v1, 0x4428($a0); or $v1, $v1, $a1; sw $v1, 0x4428($a0)`. */
export const SET_WORDS = [0x8c834428, 0x00651825, 0xac834428] as const;
/** `urgent()`'s list: `lui $v0, …; lh $a0, …($v0)`, its first ID. */
const URGENT_LIST = 0x84440000;
/** The Guild's Urgent Quests, as the list holds them: `blob/shared-urgents.c`'s table. */
export const URGENT_IDS = [1104, 1201, 1218, 2120, 2201, 3009, 3103, 3228, 2225, 2226, 3233];

/**
 * `keys_cleared`'s start, through the Village's table: `andi $v0, $a1, 0xff;
 * bnez $v0, +8; sw $s0, 8($sp); andi $v0, $a2, 0xff; sll $v1, $v0, 2; lui
 * $v0, guild; addiu $v0, $v0, guild; addu; b; lw $s0, 0($v0); andi; sll;
 * lui $v0, village; addiu $v0, $v0, village`.
 */
const KEYS_WORDS = [
  0x30a200ff,
  0x14400008,
  0xafb00008,
  0x30c200ff,
  0x00021880,
  null,
  null,
  0x00431021,
  0x10000007,
  0x8c500000,
  0x30c200ff,
  0x00021880,
  null,
  null,
] as const;
const GUILD_LUI = 5;
export interface SharedUrgents {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The clear's `posted()` call and the tables the blob reads, or why they can't be found. */
export function prepareSharedUrgents(
  vanillaEboot: Buffer,
  gameSub: LoadedOverlay,
): SharedUrgents | string {
  const mismatch = "this game's quest clear doesn't match";
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const at = segmentWordsOr0(vanillaEboot, segment);
  const end = segment.vaddr + segment.size;
  const sites: number[] = [];
  for (let pc = segment.vaddr; pc + CLEAR_WORDS.length * 4 <= end; pc += 4) {
    const matched = CLEAR_WORDS.every((w, k) => {
      const x = at(pc + k * 4);
      if (k === URGENT_AT || k === POSTED_AT || k === SET_AT) return op(x) === 3;
      return w === null ? x !== 0 : x === w;
    });
    if (matched) sites.push(pc);
  }
  if (sites.length !== 1) return mismatch;
  const site = sites[0]!;
  // For anyone posted() says no to, `beqz` skips set_cleared() alone: it lands
  // where the `b` after set_cleared() does.
  const skip = at(site + SKIP_AT * 4);
  const after = at(site + AFTER_AT * 4);
  if (
    skip >>> 16 !== BEQZ_V0 ||
    after >>> 16 !== B ||
    at(site + (AFTER_AT + 1) * 4) !== 0 ||
    branchTarget(skip, site + SKIP_AT * 4) !== branchTarget(after, site + AFTER_AT * 4)
  )
    return mismatch;
  const target = (k: number) => jumpTarget(at(site + k * 4), site + k * 4);
  const [urgent, posted, set] = [target(URGENT_AT), target(POSTED_AT), target(SET_AT)];
  // set_cleared() sets the save's bit, and urgent() lists the Urgent Quests.
  let sets = false;
  for (let pc = set; pc < set + 0x80 && !sets; pc += 4)
    sets = SET_WORDS.every((w, k) => at(pc + k * 4) === w);
  if (!sets) return mismatch;
  const lh = at(urgent + 4);
  if (at(urgent) >>> 16 !== 0x3c02 || (lh & 0xffff0000) >>> 0 !== URGENT_LIST) return mismatch;
  const list = ((at(urgent) & 0xffff) << 16) + ((lh << 16) >> 16);
  const ids: number[] = [];
  for (let k = 0; k <= URGENT_IDS.length; k++) {
    const half = list + k * 2;
    const id = (at(half & ~3) >>> ((half & 2) * 8)) & 0xffff;
    if (id === 0xffff) break;
    ids.push(id);
  }
  if (ids.join() !== URGENT_IDS.join()) return mismatch;

  const gates = prepareGates(vanillaEboot);
  if (typeof gates === "string") return gates;

  // The Guild's key quest table, from keys_cleared() in game_sub.
  const { reader, loadBase } = gameSub.ovl;
  const sub = codeWordsOr0(reader.buf, loadBase);
  const tables: number[] = [];
  for (let pc = loadBase; pc + KEYS_WORDS.length * 4 <= loadBase + reader.buf.length; pc += 4) {
    if (KEYS_WORDS.every((w, k) => w === null || sub(pc + k * 4) === w)) tables.push(pc);
  }
  if (tables.length !== 1) return "this game's key quest lists don't match";
  const lui = sub(tables[0]! + GUILD_LUI * 4);
  const addiu = sub(tables[0]! + (GUILD_LUI + 1) * 4);
  if (lui >>> 16 !== 0x3c02 || addiu >>> 16 !== 0x2442)
    return "this game's key quest lists don't match";
  const keys = (((lui & 0xffff) << 16) + ((addiu << 16) >> 16)) >>> 0;

  return {
    externs: {
      rf_urgent_cleared: gates.externs.rf_gates_cleared!,
      rf_urgent_keys: keys,
    },
    calls: [{ call: site + POSTED_AT * 4, target: posted, site: "rf_urgent_site" }],
  };
}

export const sharedUrgentsObjects = () => decodeObjects(SHARED_URGENTS_OBJECTS);

export const sharedUrgents: LoaderFeature = {
  title: "Shared Urgent Quests",
  on: (settings) => settings["quests.sharedUrgents"],
  prepare: ({ game }) => {
    const found = prepareSharedUrgents(game.eboot, game.gameSub);
    if (typeof found === "string") return found;
    return {
      ...found,
      objects: sharedUrgentsObjects(),
      report: {
        title: "Shared Urgent Quests",
        notes: [
          "An Urgent Quest cleared as another hunter's guest counts for you too, once your own Guild board would show it: your Hunter Rank there, and its key quests cleared.",
        ],
        lines: [],
        summary: "Shared Urgent Quests: a guest's Urgent Quest clear counts",
      },
    };
  },
};
