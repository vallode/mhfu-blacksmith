/**
 * Guild perks' fortune track (`blob/perks-fortune.c`): every "<Monster>
 * Fortune" and the four elders' Hoards. This finds the disc's reward paths.
 *
 * What the game does (EU addresses; the JP (FUC) disc's code matches the
 * signatures, with the same offsets, and every address here is found by
 * signature on both):
 *
 * - The carve spots are rolled by the EBOOT's carve function (EU
 *   0x0886CFA0). It finds the nearest spot with `find_spot(quest, hunter)`
 *   (EU 0x0886CEA8) and rolls the list its pointer number names, through
 *   `roll_by_pointer(quest, pointer)` (EU 0x0886D26C), which loads the
 *   pointer from `game_sub`'s carve table and tail-jumps the picker (EU
 *   0x0887265C). The carve function is called from one `game_task` `jal`
 *   (EU 0x09AAA7C8), with the quest and the hunter; a carve spot's kind is 2,
 *   its pointer number a u16 at +0x10 and its carves left a u16 at +0x12.
 * - The capture/break filler calls the same picker (EU 0x088725F4) with its
 *   list and the save's amount slot in the delay slot. Its lists are
 *   (chance, item, amount) and the cap/break index entries name the monster.
 * - The quest object's reward tables are at `*(quest + 0x5C)`: 8 bytes an
 *   entry, the kind at +0 (0x8000 main, 0xFFFF end) and the items' offset at
 *   +4 from `*(quest + 0x50)`. Its slain and captured counts are u16 per
 *   emID at +0x29C and +0x350. The save's reward box is at +0x390: 16 quest
 *   slots, then 16 capture/break ones. `RF_HOOK_REWARDS` runs after the
 *   build and before the screen.
 *
 * The Fortune hook is the carve call's (in `game_task`, so free) and the
 * capture/break picker's (EBOOT, one call outside `game_task`); the blob
 * doubles the list's rarest chances and lets the game's picker roll. Hoard
 * needs no call: `RF_HOOK_REWARDS` rolls the quest's main table once more
 * into the first free quest slot.
 *
 * The quest's own rewards need no call either: once a covered monster is
 * slain or captured, the quest frame doubles the rare entries of the quest's
 * reward lists in place (through the quest object's global, which the carve
 * call loads its first argument from), so the game's walk or Poogie's
 * picker rolls them, and the rewards hook puts them back.
 */
import {
  CARVE_INDEX_COUNT,
  CARVE_INDEX_SIZE,
  CARVE_KINDS,
  CARVE_POINTER_COUNT,
  CODE_CARVES,
  REWARD_RANKS,
  locateRewardTables,
} from "mhfu-extract/src/monsters/rewards.js";
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { PICKER_SIGNATURE } from "./poogie-luck.js";
import {
  findUnique,
  hiLo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  type Segment,
} from "./mips.js";

const masked = (words: readonly number[]) => words.map(maskImmediates);
const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/**
 * `find_spot(quest, hunter)` (EU 0x0886CEA8), immediates masked: it walks
 * the 20 spot records, matching the hunter's area (`+0x29A`) and distance.
 */
export const FIND_SPOT_SIGNATURE = masked([
  0x3c020000, 0x8c420000, 0x00003821, 0x24420004, 0x3c030000, 0x44832000, 0x3c030000, 0x44832800,
  0x34060000, 0x94430010, 0x50660000,
]);

/** The capture/break picker call's delay slot: `addiu $a1, $r, 0x392` (the save's amount slot). */
const CAP_AMOUNT = [0x09, 0x392] as const;
/** A carve pointer table's list offset in `roll_by_pointer`: `lui $v0; addiu $v0, $v0, lo`. */
const CARVE_ROLL = 0x38 as const;

export const FORTUNE_OFF: Record<string, number> = {
  rf_perks_fortune: 0,
  rf_perks_fortune_site: 0xffff,
  rf_perks_fortune_calls: 0,
  rf_perks_fortune_find_spot: 0,
  rf_perks_fortune_carve_pointers: 0,
  rf_perks_fortune_cap_pointers: 0,
  rf_perks_fortune_cap_index: 0,
  rf_perks_fortune_picker: 0,
  rf_perks_fortune_quest: 0,
};

export interface Fortune {
  /** Hook 8's calls: the carve roll (game_task), then the capture/break picker. */
  calls: HookCall[];
  externs: Record<string, number>;
  /** The carve pointer number's species (`blob/perks-fortune.c`). */
  data: Record<string, Buffer>;
}

/** The `jal` target `target` in `buf` (code at `base`): their vaddrs. */
function jalsTo(buf: Buffer, base: number, target: number): number[] {
  const found: number[] = [];
  for (let at = 0; at + 4 <= buf.length; at += 4) {
    const w = word(buf, at);
    if (w >>> 26 === 0x03 && jumpTarget(w, base + at) === target) found.push(base + at);
  }
  return found;
}

/** The start of the function holding `vaddr`: the nearest `addiu $sp, $sp, -n` before it. */
function functionStart(
  eboot: Buffer,
  segment: Segment,
  vaddr: number,
  limit = 0x800,
): number | null {
  for (let at = vaddr; at >= vaddr - limit && at >= segment.vaddr; at -= 4) {
    const w = word(eboot, segment.offset + (at - segment.vaddr));
    if (w >>> 16 === 0x27bd && w & 0x8000) return at;
  }
  return null;
}

/** The carve pointer-number to species table (`blob/perks-fortune.c`). */
function speciesTable(ovl: OvlFile): Buffer | string {
  const tables = locateRewardTables(ovl);
  if (!tables) return "this game's carve reward tables don't match";
  const table = Buffer.alloc(CARVE_POINTER_COUNT);
  const set = (pointer: number, emId: number) => {
    if (pointer >= CARVE_POINTER_COUNT) return;
    if (table[pointer] && table[pointer] !== emId) table[pointer] = 0;
    else table[pointer] = emId;
  };
  const ranks = CARVE_KINDS.length * REWARD_RANKS.length;
  for (let i = 0; i < CARVE_INDEX_COUNT; i++) {
    for (let k = 0; k < ranks; k++) {
      const pointer = ovl.reader.u16(tables.carves.index + i * CARVE_INDEX_SIZE + k * 2);
      if (pointer !== 0xffff) set(pointer, i + 1);
    }
  }
  for (const carve of CODE_CARVES) {
    for (const pointer of carve.pointers) set(pointer, carve.emId);
  }
  return table;
}

/**
 * The carve function's `game_task` call and the pointer table it rolls from,
 * or why they can't be found.
 */
function findCarve(
  vanillaEboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
  findSpot: number,
  expectedTable: number,
): { call: number; start: number } | string {
  const game = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  const sites: number[] = [];
  for (let at = segment.offset; at + 4 <= segment.offset + segment.size; at += 4) {
    const vaddr = segment.vaddr + (at - segment.offset);
    const w = word(vanillaEboot, at);
    if (w >>> 26 === 0x03 && jumpTarget(w, vaddr) === findSpot) sites.push(vaddr);
  }
  for (const site of sites) {
    const start = functionStart(vanillaEboot, segment, site);
    if (start == null) continue;
    const calls = jalsTo(game, base, start);
    if (calls.length !== 1) continue;
    const rollAt = start + CARVE_ROLL;
    if (rollAt + 8 > segment.vaddr + segment.size) continue;
    const roll = word(vanillaEboot, segment.offset + (rollAt - segment.vaddr));
    if (roll >>> 26 !== 0x03) continue;
    const target = jumpTarget(roll, rollAt);
    if (target < segment.vaddr || target + 0x14 > segment.vaddr + segment.size) continue;
    const lui = word(vanillaEboot, segment.offset + (target - segment.vaddr) + 8);
    const addiu = word(vanillaEboot, segment.offset + (target - segment.vaddr) + 0xc);
    if (lui >>> 26 !== 0x0f || addiu >>> 26 !== 0x09) continue;
    if (hiLo(lui, addiu) !== expectedTable) continue;
    return { call: calls[0]!, start };
  }
  return "this game's carve roll doesn't match";
}

/**
 * The global holding the quest object: the carve call's `$a0`, loaded by the
 * `lui $v0, hi` and `lw $a0, lo($v0)` just before the `jal` (EU 0x08A62C7C).
 */
function questGlobal(gameTask: LoadedOverlay, call: number): number | null {
  const at = call - gameTask.ovl.loadBase;
  if (at < 8) return null;
  const lui = gameTask.ovl.reader.buf.readUInt32LE(at - 8);
  const lw = gameTask.ovl.reader.buf.readUInt32LE(at - 4);
  if (lui >>> 26 !== 0x0f || lw >>> 26 !== 0x23) return null;
  if (((lw >>> 16) & 31) !== 4 || ((lw >>> 21) & 31) !== ((lui >>> 16) & 31)) return null;
  return luiLwAddress(lui, lw);
}

/** The capture/break picker call's vaddr, or null. */
function findCapCall(vanillaEboot: Buffer, segment: Segment, picker: number): number | null {
  for (let at = segment.offset; at + 8 <= segment.offset + segment.size; at += 4) {
    const vaddr = segment.vaddr + (at - segment.offset);
    const w = word(vanillaEboot, at);
    if (w >>> 26 !== 0x03 || jumpTarget(w, vaddr) !== picker) continue;
    const delay = word(vanillaEboot, at + 4);
    if (delay >>> 26 !== CAP_AMOUNT[0]) continue;
    if (((delay >>> 16) & 31) !== 5 || (delay & 0xffff) !== CAP_AMOUNT[1]) continue;
    return vaddr;
  }
  return null;
}

/** The fortune track's calls, externs and table, or why they can't be found. */
export function prepareFortune(
  vanillaEboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
): Fortune | string {
  const [picker] = findUnique(vanillaEboot, segment, [PICKER_SIGNATURE]);
  if (picker == null) return "this EBOOT's reward picker doesn't match";
  const [findSpot] = findUnique(vanillaEboot, segment, [FIND_SPOT_SIGNATURE], maskImmediates);
  if (findSpot == null) return "this game's carve spot scan doesn't match";

  const tables = locateRewardTables(gameSub.ovl);
  if (!tables) return "this game's carve reward tables don't match";
  const carvePointers = gameSub.ovl.loadBase + tables.carves.pointers;
  const capPointers = gameSub.ovl.loadBase + tables.capBreak.pointers;
  const capIndex = gameSub.ovl.loadBase + tables.capBreak.index;

  const carve = findCarve(vanillaEboot, segment, gameTask, findSpot, carvePointers);
  if (typeof carve === "string") return carve;
  const quest = questGlobal(gameTask, carve.call);
  if (quest == null) return "this game's quest object doesn't match";
  const capCall = findCapCall(vanillaEboot, segment, picker);
  if (capCall == null) return "this game's capture and break rewards don't match";

  const species = speciesTable(gameSub.ovl);
  if (typeof species === "string") return species;

  const calls: HookCall[] = [
    { call: carve.call, target: carve.start, overlay: gameTask },
    { call: capCall, target: picker },
  ];
  return {
    calls,
    externs: {
      rf_perks_fortune: 1,
      rf_perks_fortune_calls: calls.length,
      rf_perks_fortune_find_spot: findSpot,
      rf_perks_fortune_carve_pointers: carvePointers,
      rf_perks_fortune_cap_pointers: capPointers,
      rf_perks_fortune_cap_index: capIndex,
      rf_perks_fortune_picker: picker,
      rf_perks_fortune_quest: quest,
    },
    data: { rf_perks_fortune_carve_species: species },
  };
}
