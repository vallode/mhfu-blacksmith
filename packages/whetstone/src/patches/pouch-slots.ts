/**
 * More pouch slots (for testing in game, `ModsOptions.pouchSlots`; the Guild
 * perks later): the item pouch grows past 24 slots, and the item bar and
 * every pouch search in a quest go through them. The plan and what it rests
 * on are in `docs/pouch-slots.md`; the blob is `blob/pouch-slots.c`.
 *
 * What the game does (EU addresses):
 *
 * - The live pouch (W) is 24 slots `{ u16 item, s16 amount }` at save
 *   `+0x6AEA6`, and a 25th the bow's bar takes as a marker, with the area,
 *   map and flag bytes straight after. `pouch_slot(save, n)` (0x08856884)
 *   returns slot `n`, clamping `n` past 24 to 0 (`slti $v0, $a1, 0x19`).
 * - Two EBOOT and 17 `game_task` loads reach W by address: `lui r, 7`, an
 *   `addu` with the save, then `lhu -0x515A` (the item) or `lh -0x5158`
 *   (the amount).
 * - Loops over it are bounded in their own code: `0x18` the slots, `0x17`
 *   the last, `0x19` the bow's bar.
 *
 * This moves W into `rf_save_data` (`POUCH_AT`), where the save keeps it and
 * it has room for `POUCH_MAX` slots: `pouch_slot`'s `ori` and each by-address
 * load take the new offset (their `lui 7` becomes `lui 6`). The bounds go to
 * the blob as a table, which writes them for the slots it gives the pouch.
 * Most bounds are found by the function they're in: its masked words'
 * fingerprint (`FINGERPRINTS`), the same on every disc whose code differs
 * only in addresses; the START menu's item cursor's counts by the call.
 *
 * The START menu's Combine draw (0x088172D8) names the slot under the cursor from
 * P in town, by address: past slot 24 that's the bits after P, read as items
 * whose names are anywhere, and the game crashed printing one. It takes
 * `pouch_slot`'s (`COMBINE_BASE`), as in a quest and as its list does.
 *
 * Left at 24: the loops that walk the save's pouch (P) as well as W (EU
 * 0x088292AC's tidy) and the copy of the pouch to a 24-slot stack
 * array (0x088197A0).
 *
 * In `game_task`, the delivery list (0x09B61A80) and the two random picks of
 * a pouch slot (a Melynx's steal, 0x09AF4340 and 0x09B38708) keep their slots
 * in arrays of 24: the list in its object at `+0x796`, the picks on the
 * stack. They take `POUCH_MAX` (`findHandIns`): the list's table moves past
 * the object's end, which grows by it, and the picks' frames grow.
 *
 * In town the game keeps 24 slots, a window of W the blob moves with
 * `pouch_slot`'s `ori` as the pouch's lists turn their pages: it takes the
 * lists' page header call and the town's frame (`findTownSites`) through
 * hook 8 (`docs/pouch-slots.md`, "Town").
 */
import { decodeObjects } from "../blob/link.js";
import { POUCH_SLOTS_OBJECTS } from "../blob/pouch-slots-object.js";
import type { GameData } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { findQuestLoadSites } from "./game-hooks.js";
import { findTownSites } from "./photo.js";
import {
  ADDIU,
  ADDU,
  codeSegment,
  functionStart,
  jalTo,
  JR_RA,
  jumpTarget,
  LH,
  LHU,
  LUI,
  maskImmediates,
  op,
  ORI,
  rs,
  rt,
  type Segment,
  segmentOffset,
} from "./mips.js";

/** The game's pouch slots. */
export const POUCH_GAME_SLOTS = 24;
/** The most slots the moved pouch has room for (`RF_POUCH_MAX`). */
export const POUCH_MAX = 48;
/** W's offset in the save, moved: `rf_save_data` (save `+0x666E0`) `+ pouch` (`blob/rf.h`). */
export const POUCH_AT = 0x666e0 + 3466;
/** W's offset in the save, as the game has it. */
export const POUCH_GAME_AT = 0x6aea6;
/** P's offset in the save: 24 slots, then a bit an item. */
const SAVE_POUCH = 0x43c8;

/** `lui 7` + this reaches W from the save in the game; `lui 6` + `MOVED` in this one. */
const GAME_LOW = POUCH_GAME_AT - 0x70000;
const MOVED_LOW = POUCH_AT - 0x60000;

/**
 * `pouch_slot(save, n)`, all of it: `slti $v0, $a1, 0x19; bnezl $v0, +3;
 * sll $v0, $a1, 2; move $a1, $zero; sll $v0, $a1, 2; lui $at, 6; addu $v0,
 * $a0, $v0; ori $at, $at, 0xAEA6; jr $ra; addu $v0, $v0, $at`.
 */
const POUCH_SLOT = [
  0x28a20019, 0x54400003, 0x00051080, 0x00002821, 0x00051080, 0x3c010006, 0x00821021, 0x3421aea6,
  0x03e00008, 0x00411021,
];
const POUCH_SLOT_ORI = 7;

/**
 * The game's test for a quest that hands out its own pouch (EU 0x08855410):
 * `lui $v0; lw $v0, global($v0); lw $v0, 0x28($v0); andi $v0, $v0, 0x10;
 * jr $ra; sltu $v0, $zero, $v0`.
 */
const STASHING = [0x3c020000, 0x8c420000, 0x8c420028, 0x30420010, JR_RA, 0x0002102b];
const STASHING_MASK = [0xffff0000, 0xffff0000, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff];

/**
 * A function the bounds are in: `words` from its start (the `addiu $sp`
 * before a call of `pouch_slot` or a load of W) fingerprint to `hash`
 * (`fingerprint`), and `bounds` are the words, from its start, that hold one.
 */
export interface PouchFunction {
  /** Its EU address, for reading. */
  eu: number;
  words: number;
  hash: number;
  bounds: readonly number[];
}

/**
 * The functions with bounds over W, EU's. The cursor's counts aren't here,
 * nor are `pouch_slot`'s clamp and the Items list's pages.
 */
const DELIVERY_BUILD = 0x09b61a80;
const PICK_ITEM = 0x09af4340;
const PICK_LISTED = 0x09b38708;

export const FINGERPRINTS: {
  eboot: readonly PouchFunction[];
  gameTask: readonly PouchFunction[];
} = {
  eboot: [
    { eu: 0x0881c1c8, words: 10, hash: 0x6576cf33, bounds: [9] },
    { eu: 0x0881db5c, words: 620, hash: 0x95f3fb1e, bounds: [16, 248, 259, 619] },
    { eu: 0x0884706c, words: 35, hash: 0x712616b7, bounds: [34] },
    { eu: 0x088568ac, words: 20, hash: 0xfc98d8ae, bounds: [19] },
    { eu: 0x08856920, words: 37, hash: 0xb855bbcb, bounds: [36] },
    { eu: 0x088569f8, words: 52, hash: 0xb9a41ea9, bounds: [51] },
    { eu: 0x08857558, words: 17, hash: 0x5300aedb, bounds: [16] },
    { eu: 0x0886c914, words: 71, hash: 0xd6f63092, bounds: [70] },
    { eu: 0x08874ab0, words: 73, hash: 0xc0f590bc, bounds: [72] },
    { eu: 0x08879198, words: 48, hash: 0x78168011, bounds: [47] },
    { eu: 0x0887d0d0, words: 241, hash: 0x066b682a, bounds: [240] },
    { eu: 0x088d722c, words: 23, hash: 0x1c57597d, bounds: [22] },
    { eu: 0x088d72a4, words: 279, hash: 0xfdddc81b, bounds: [155, 278] },
    { eu: 0x088d7ad8, words: 36, hash: 0xc6db6e6b, bounds: [34, 35] },
    { eu: 0x088d81fc, words: 90, hash: 0xb9ee40c5, bounds: [17, 28, 54, 65, 89] },
    { eu: 0x088d839c, words: 88, hash: 0xd8d3ea14, bounds: [16, 87] },
    { eu: 0x088292ac, words: 177, hash: 0x5fb4e8b4, bounds: [141, 157, 176] },
    { eu: 0x088295c0, words: 30, hash: 0x827edf3f, bounds: [16, 29] },
  ],
  gameTask: [
    { eu: 0x09a654f0, words: 243, hash: 0xf835c0f7, bounds: [236, 242] },
    { eu: 0x09a68028, words: 50, hash: 0xaa5ff671, bounds: [49] },
    { eu: 0x09a75a80, words: 1139, hash: 0x3ce3e793, bounds: [1138] },
    { eu: 0x09a99fd0, words: 133, hash: 0xaa963509, bounds: [132] },
    { eu: 0x09b61870, words: 47, hash: 0x7db002cd, bounds: [46] },
    // The delivery list's build (its table's zeroing, then the scan), and the two picks.
    { eu: DELIVERY_BUILD, words: 103, hash: 0x54d6e902, bounds: [34, 92] },
    { eu: PICK_ITEM, words: 133, hash: 0x131fc452, bounds: [92] },
    { eu: PICK_LISTED, words: 113, hash: 0xe5dca07b, bounds: [70] },
  ],
};

/**
 * How many bounds each file has: the EBOOT's with `pouch_slot`'s clamp, the
 * Items list's pages, the cursor's counts and Combine's draw's.
 */
export const POUCH_BOUNDS = { eboot: 44, gameTask: 12 } as const;
/** How many loads reach W by address. */
export const POUCH_LOADS = { eboot: 2, gameTask: 17 } as const;

/** FNV-1a over `words` words from `at`, each through `maskImmediates`. */
export function fingerprint(buf: Buffer, at: number, words: number): number {
  let h = 0x811c9dc5;
  for (let k = 0; k < words; k++) {
    const w = maskImmediates(buf.readUInt32LE(at + k * 4));
    for (let b = 0; b < 32; b += 8) h = Math.imul(h ^ ((w >>> b) & 0xff), 0x01000193) >>> 0;
  }
  return h;
}

/** A file's code: the buffer, where its code is, and how it's loaded. */
export interface Code {
  buf: Buffer;
  segment: Segment;
}

const wordAt = (code: Code, vaddr: number) =>
  code.buf.readUInt32LE(segmentOffset(code.segment)(vaddr));
const inCode = (code: Code, vaddr: number) =>
  vaddr >= code.segment.vaddr && vaddr + 4 <= code.segment.vaddr + code.segment.size;

/** The register an instruction writes, or -1: enough for the loads' neighbourhoods. */
function writes(w: number): number {
  const o = op(w);
  if (o === 0) {
    const funct = w & 0x3f;
    return funct === 0x08 || funct === 0x18 || funct === 0x19 || funct === 0x1a || funct === 0x1b
      ? -1
      : (w >>> 11) & 31;
  }
  if (o === 0x03) return 31;
  if (o >= 0x08 && o <= 0x0f) return rt(w); // addi … lui
  if (o >= 0x20 && o <= 0x26) return rt(w); // the loads
  return -1;
}

/** Whether an instruction reads register `r`, roughly: its rs, or its rt unless it writes it. */
function reads(w: number, r: number): boolean {
  if (r === 0) return false;
  const o = op(w);
  if (o === 0x02 || o === 0x03 || o === LUI) return false;
  if (rs(w) === r) return true;
  return rt(w) === r && writes(w) !== r;
}

export interface WLoad {
  /** The load: `lhu -0x515A` or `lh -0x5158`. */
  load: number;
  /** Its `lui r, 7`. */
  lui: number;
}

/**
 * Each load of W by address in `code`: the load, and the `lui 7` of the
 * `addu` its base comes from; or why one doesn't fit the pattern.
 */
export function findWLoads(code: Code): WLoad[] | string {
  const found: WLoad[] = [];
  const end = code.segment.vaddr + code.segment.size;
  for (let at = code.segment.vaddr; at < end; at += 4) {
    const w = wordAt(code, at);
    const low = (w << 16) >> 16;
    const isItem = op(w) === LHU && low === GAME_LOW;
    const isAmount = op(w) === LH && low === GAME_LOW + 2;
    if (!isItem && !isAmount) continue;
    const base = rs(w);
    // The addu that made the base, and the lui of one of its operands.
    let sum = -1;
    for (let back = at - 4; back >= at - 24 && inCode(code, back); back -= 4) {
      const b = wordAt(code, back);
      if (op(b) === 0 && (b & 0x3f) === ADDU && ((b >>> 11) & 31) === base) {
        sum = back;
        break;
      }
      if (writes(b) === base) break;
    }
    if (sum < 0) return `a load of the pouch at 0x${at.toString(16)} has no addu before it`;
    const s = wordAt(code, sum);
    let lui = -1;
    for (let back = sum - 4; back >= sum - 32 && inCode(code, back); back -= 4) {
      const b = wordAt(code, back);
      if (op(b) === LUI && (b & 0xffff) === 7 && (rt(b) === rs(s) || rt(b) === rt(s))) {
        lui = back;
        break;
      }
    }
    if (lui < 0) return `a load of the pouch at 0x${at.toString(16)} has no lui 7 before it`;
    // The lui's register is read by nothing but its addu before that.
    const r = rt(wordAt(code, lui));
    for (let k = lui + 4; k < sum; k += 4) {
      const b = wordAt(code, k);
      if (reads(b, r)) return `the lui at 0x${lui.toString(16)} is read before its addu`;
      if (writes(b) === r) return `the lui at 0x${lui.toString(16)} is overwritten`;
    }
    found.push({ load: at, lui });
  }
  return found;
}

/** The sites in `code` at which a call of a function in `targets` is made. */
function callsOf(code: Code, targets: readonly number[]): number[] {
  const jals = new Set(targets.map(jalTo));
  const found: number[] = [];
  const end = code.segment.vaddr + code.segment.size;
  for (let at = code.segment.vaddr; at < end; at += 4) {
    if (jals.has(wordAt(code, at))) found.push(at);
  }
  return found;
}

/**
 * The functions in `table` found in `code` from `anchors`' starts: their bounds' addresses,
 * and where each starts, by its EU address.
 */
function fingerprinted(
  code: Code,
  anchors: readonly number[],
  table: readonly PouchFunction[],
): { bounds: number[]; starts: Map<number, number> } | string {
  const starts = new Set<number>();
  for (const at of anchors) {
    const start = functionStart(code.buf, code.segment, at, 0x4000);
    if (start !== null) starts.add(start);
  }
  const bounds: number[] = [];
  const found = new Map<number, number>();
  for (const fn of table) {
    const hits = [...starts].filter((start) => {
      const offset = segmentOffset(code.segment)(start);
      return (
        offset + fn.words * 4 <= code.segment.offset + code.segment.size &&
        fingerprint(code.buf, offset, fn.words) === fn.hash
      );
    });
    if (hits.length !== 1) return `the pouch function at EU 0x${fn.eu.toString(16)} isn't found`;
    bounds.push(...fn.bounds.map((k) => hits[0]! + k * 4));
    found.set(fn.eu, hits[0]!);
  }
  return { bounds, starts: found };
}

/** A bound's instruction: `slti`/`sltiu` against it, or `li` it, with 0x17-0x19 or 3 pages. */
function isBound(w: number): boolean {
  const imm = w & 0xffff;
  if ((imm < 0x17 || imm > 0x19) && imm !== PAGES) return false;
  const o = op(w);
  return o === 0x0a || o === 0x0b || (o === ADDIU && rs(w) === 0);
}

/**
 * The START menu's item cursor's calls (EU 0x0881C098, `cursor(menu,
 * &menu->slot, buttons, count)`): `addiu $a1, rX, 0x586` (or `0x595`, the
 * second item chosen), the `jal`, `li $a3, 0x18` in its delay slot. Their
 * counts.
 */
function cursorCounts(code: Code): number[] {
  const found: number[] = [];
  const end = code.segment.vaddr + code.segment.size;
  for (let at = code.segment.vaddr + 8; at + 4 < end; at += 4) {
    const w = wordAt(code, at);
    if (op(w) !== 0x03 || wordAt(code, at + 4) !== 0x24070018) continue;
    const a1 = [wordAt(code, at - 4), wordAt(code, at - 8)].find(
      (b) => op(b) === ADDIU && rt(b) === 5,
    );
    if (a1 && ((a1 & 0xffff) === 0x586 || (a1 & 0xffff) === 0x595)) found.push(at + 4);
  }
  return found;
}

/** The START menu Items list's pages of 8. */
const PAGES = 3;

/**
 * The pouch list's draw (EU 0x088198E4, the Items list's in a quest, the
 * Item Box's Put In and the START menu's Items page in town) prints its page as "page/3":
 * `andi $a2, $s0, 0xFFFF; move $a0, $s5; addiu $a1, $sp, 0x58; li $a3, 3;
 * move $t0, $zero; jal print`. The `li`, and the `jal` two words on.
 */
const PAGE_COUNT = [0x3206ffff, 0x02a02021, 0x27a50058, 0x24070003, 0x00004021, 0x0c000000];
const PAGE_COUNT_AT = 3;
const HEADER_AT = 5;

function pageCount(code: Code): number | null {
  let found: number | null = null;
  const end = code.segment.vaddr + code.segment.size - PAGE_COUNT.length * 4;
  for (let at = code.segment.vaddr; at <= end; at += 4) {
    if (
      PAGE_COUNT.every((w, k) => maskImmediates(wordAt(code, at + k * 4)) === maskImmediates(w))
    ) {
      if (PAGE_COUNT.slice(0, -1).some((w, k) => wordAt(code, at + k * 4) !== w)) continue;
      if (found !== null) return null;
      found = at + PAGE_COUNT_AT * 4;
    }
  }
  return found;
}

/**
 * START Combine's draw picking the pouch it names the cursor's item from (EU 0x08817358):
 * `andi $v0, $v0, 0x200` (in a quest), `sltu $v0, $zero, $v0; bnel $v0, $v1, +n;
 * addiu rX, $a0, 0x43C8` (P), then `jal pouch_slot; move $a1, $zero` (W).
 */
const COMBINE_BASE = [0x30420200, 0x0002102b, 0x54430000, 0x24800000 | SAVE_POUCH] as const;
const COMBINE_BASE_MASK = [0xffffffff, 0xffffffff, 0xffff0000, 0xffe0ffff] as const;
/** The branch and P's address in its delay slot: without them it's `pouch_slot`'s, always. */
const COMBINE_BRANCH = 2;

/** Where the draw of START's Combine takes P in town: its `bnel`; or null. */
export function combineBase(code: Code, slot: number): number | null {
  const found = callsOf(code, [slot]).filter((call) => {
    const at = call - COMBINE_BASE.length * 4;
    return (
      inCode(code, at) &&
      COMBINE_BASE.every((w, k) => (wordAt(code, at + k * 4) & COMBINE_BASE_MASK[k]!) >>> 0 === w)
    );
  });
  return found.length === 1 ? found[0]! - (COMBINE_BASE.length - COMBINE_BRANCH) * 4 : null;
}

/** `slti $v0, $a1, 0x18`: the bound of the draw's two searches for the result's stack. */
const COMBINE_BOUND = 0x28a20018;

/** Those bounds (EU 0x08817C40, 0x08817F8C), from `combine` to the draw's end. */
function combineBounds(code: Code, combine: number): number[] {
  const found: number[] = [];
  for (let at = combine; inCode(code, at) && wordAt(code, at) !== JR_RA; at += 4) {
    if (wordAt(code, at) === COMBINE_BOUND) found.push(at);
  }
  return found;
}

export interface PouchSites {
  /** `pouch_slot`'s `ori`. */
  ori: number;
  eboot: { loads: WLoad[]; bounds: number[] };
  gameTask: { loads: WLoad[]; bounds: number[] };
  /** Words in `game_task` that hold the delivery list and the picks to 24 (`findHandIns`). */
  wide: Edit[];
  /** The `bnel` that has START's Combine name items from P in town (`combineBase`). */
  combine: number;
  /** The game's stash test. */
  stashing: number;
  /** The pouch list's call to print its page header. */
  header: { call: number; target: number };
  /** The abandoned quest's ending's call that gives the departure's pouch back. */
  restore: { call: number; target: number };
  /** A quest's end's calls that give the pouch back after a lent one: any quest's, the Training School's. */
  unlend: { call: number; target: number }[];
}

const overlayCode = (game: GameData): Code => {
  const { ovl } = game.gameTask;
  return {
    buf: ovl.reader.buf,
    segment: { offset: 0, vaddr: ovl.loadBase, size: ovl.reader.buf.length & ~3 },
  };
};

/** Every site this needs on a disc, or why not. */
export function findPouchSites(game: GameData): PouchSites | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const eboot: Code = { buf: game.eboot, segment };
  const gameTask = overlayCode(game);
  const slot = callsOfSignature(eboot, POUCH_SLOT);
  if (slot === null) return "this game's pouch_slot doesn't match";
  const stashing = findStashing(eboot);
  if (stashing === null) return "this game's pouch stash test doesn't match";
  const ebootLoads = findWLoads(eboot);
  if (typeof ebootLoads === "string") return ebootLoads;
  const taskLoads = findWLoads(gameTask);
  if (typeof taskLoads === "string") return taskLoads;
  if (ebootLoads.length !== POUCH_LOADS.eboot || taskLoads.length !== POUCH_LOADS.gameTask) {
    return "this game's loads of the pouch don't match";
  }
  const anchors = (code: Code, loads: WLoad[]) => [
    ...callsOf(code, [slot]),
    ...loads.map((l) => l.load),
  ];
  const ebootFound = fingerprinted(eboot, anchors(eboot, ebootLoads), FINGERPRINTS.eboot);
  if (typeof ebootFound === "string") return ebootFound;
  const ebootBounds = ebootFound.bounds;
  const taskFound = fingerprinted(gameTask, anchors(gameTask, taskLoads), FINGERPRINTS.gameTask);
  if (typeof taskFound === "string") return taskFound;
  const restore = leaf(eboot, RESTORE);
  const restores = restore === null ? [] : callsOf(eboot, [restore]);
  if (restore === null || restores.length !== 1) {
    return "this game's pouch restore on Abandon Quest doesn't match";
  }
  const unlend: PouchSites["unlend"] = [];
  for (const fn of UNLEND) {
    const target = leaf(eboot, fn);
    const calls = target === null ? [] : callsOf(eboot, [target]);
    if (target === null || calls.length !== 1) {
      return "this game's pouch restore after a lent one doesn't match";
    }
    unlend.push({ call: calls[0]!, target });
  }
  const handIns = findHandIns(gameTask, taskFound.starts);
  if (typeof handIns === "string") return handIns;
  const taskBounds = [...taskFound.bounds, ...handIns.bounds];
  const combine = combineBase(eboot, slot);
  if (combine === null) return "this game's START Combine doesn't match";
  const pages = pageCount(eboot);
  if (pages === null) return "this game's Items list's pages don't match";
  const allEboot = [
    ...new Set([
      slot,
      pages,
      ...ebootBounds,
      ...cursorCounts(eboot),
      ...combineBounds(eboot, combine),
    ]),
  ].sort((a, b) => a - b);
  const allTask = [...new Set(taskBounds)].sort((a, b) => a - b);
  for (const [code, sites] of [
    [eboot, allEboot],
    [gameTask, allTask],
  ] as const) {
    const off = sites.find((at) => !isBound(wordAt(code, at)));
    if (off !== undefined) return `the pouch bound at 0x${off.toString(16)} isn't one`;
  }
  if (allEboot.length !== POUCH_BOUNDS.eboot || allTask.length !== POUCH_BOUNDS.gameTask) {
    return "this game's pouch bounds don't match";
  }
  return {
    ori: slot + POUCH_SLOT_ORI * 4,
    eboot: { loads: ebootLoads, bounds: allEboot },
    gameTask: { loads: taskLoads, bounds: allTask },
    wide: handIns.edits,
    combine,
    stashing,
    restore: { call: restores[0]!, target: restore },
    unlend,
    header: {
      call: pages + (HEADER_AT - PAGE_COUNT_AT) * 4,
      target: jumpTarget(
        wordAt(eboot, pages + (HEADER_AT - PAGE_COUNT_AT) * 4),
        pages + (HEADER_AT - PAGE_COUNT_AT) * 4,
      ),
    },
  };
}

/**
 * The EBOOT's copy of the hunter's 24 slots, as they left with them, back to the save's
 * pouch (`addiu $sp`): the ending of an abandoned quest (EU 0x088741D4).
 */
const RESTORE = { first: 0x27bd, words: 17, hash: 0x890a7df9 };
/**
 * And its copies of the stash back to the save's pouch (`addiu $sp`), as a quest that lent one
 * ends: any quest's (EU 0x0887EB20) and the Training School's (EU 0x0887EA88).
 */
const UNLEND = [
  { first: 0x27bd, words: 24, hash: 0xaf070336 },
  { first: 0x27bd, words: 38, hash: 0x532e6ca },
];

/**
 * The EBOOT's count(save, item), room(save, item) and has_free(save) over P: each
 * function's first word (`lui $v0` for the save, or has_free's `addiu $v1, $a0, 0x4a0`)
 * and the fingerprint of its first words.
 */
const COUNT = { first: 0x3c02, words: 22, hash: 0xc7efc93f };
const ROOM = { first: 0x3c02, words: 30, hash: 0x88c7c5f2 };
const HAS_FREE = { first: 0x2483, words: 14, hash: 0x689abe82 };
/** lobby_task's check of a box slot that Take Out takes from, `check(menu, slot)` (`andi $v0, $a1, 0xffff`). */
const TAKE_CHECK = { first: 0x30a2, words: 20, hash: 0x3c7745cd };
/**
 * The EBOOT's tidy and sort of the pouch, `sort(menu, from_save)` (`addiu $sp`): SELECT's sort
 * on a list of the pouch, and Combine's tidy after it combines.
 */
const SORT = { first: 0x27bd, words: 30, hash: 0xa81135bf };
/** Its calls: the EBOOT's (the START menu's Items list and Combine) and lobby_task's lists'. */
export const SORT_CALLS = { eboot: 3, lobby: 4 } as const;
/** Its calls: the Item Box's Take Out's two. */
export const TAKE_CALLS = 2;
/** lobby_task's calls to room: two shops' "How many?" and a gift's. */
export const ROOM_CALLS = 3;
/** And to has_free: two shops' Buy lists opening. */
export const FREE_CALLS = 2;
/** The item panels' calls to count, each with the box's count within this many words after. */
export const PANEL_CALLS = 8;
const PANEL_REACH = 8;
/**
 * The EBOOT's calls to count with the box's after them: the smithy's `creatable` (2, by
 * `where`), a material line's "pouch (box)" and a count of a list of items.
 */
export const EBOOT_PANEL_CALLS = 4;
/**
 * lobby_task's `spend(menu, item, amount)` (`addiu $sp`): the smithy's take of a material,
 * from the save's first stack of it (count, then add with minus that), then the box.
 */
const SPEND = { first: 0x27bd, words: 40, hash: 0x70944cd4 };
/** Its calls, each a material of what the smithy makes or improves. */
export const SPEND_CALLS = 6;
/**
 * The EBOOT's `no_bullets(hunter)` (`addiu $sp`): whether a bowgun has none it can fire in P,
 * which the town warns of as a quest is taken.
 */
const NO_BULLETS = { first: 0x27bd, words: 69, hash: 0xb19c39fa };
/** lobby_task's calls to it: the village's quests and the Guild Hall's. */
export const NO_BULLETS_CALLS = 2;

export interface ShopSites {
  count: number;
  room: number;
  free: number;
  take: number;
  sort: number;
  spend: number;
  noBullets: number;
  /** The calls hook 8 takes, in lobby_task. */
  calls: { call: number; target: number }[];
  /** And in the EBOOT. */
  ebootCalls: { call: number; target: number }[];
}

/** The leaf function in `code` starting `fn.first` whose first words fingerprint to `fn.hash`, once; or null. */
function leaf(code: Code, fn: { first: number; words: number; hash: number }): number | null {
  let found: number | null = null;
  const at = segmentOffset(code.segment);
  const end = code.segment.vaddr + code.segment.size - fn.words * 4;
  for (let pc = code.segment.vaddr; pc <= end; pc += 4) {
    if (code.buf.readUInt32LE(at(pc)) >>> 16 !== fn.first) continue;
    if (fingerprint(code.buf, at(pc), fn.words) !== fn.hash) continue;
    if (found !== null) return null;
    found = pc;
  }
  return found;
}

/** What the town asks of the pouch about an item: count, room, has_free and lobby_task's calls to them. */
export function findShopSites(game: GameData): ShopSites | string {
  const segment = codeSegment(game.eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const eboot: Code = { buf: game.eboot, segment };
  const count = leaf(eboot, COUNT);
  const room = leaf(eboot, ROOM);
  const free = leaf(eboot, HAS_FREE);
  if (count === null || room === null || free === null) {
    return "this game's pouch count, room and has_free don't match";
  }
  const { ovl } = game.lobbyTask;
  const lobby: Code = {
    buf: ovl.reader.buf,
    segment: { offset: 0, vaddr: ovl.loadBase, size: ovl.reader.buf.length & ~3 },
  };
  const rooms = callsOf(lobby, [room]);
  if (rooms.length !== ROOM_CALLS) return "this game's calls to the pouch's room don't match";
  const frees = callsOf(lobby, [free]);
  if (frees.length !== FREE_CALLS) return "this game's calls to the pouch's has_free don't match";
  const take = leaf(lobby, TAKE_CHECK);
  const takes = take === null ? [] : callsOf(lobby, [take]);
  if (take === null || takes.length !== TAKE_CALLS) return "this game's Take Out doesn't match";
  const sort = leaf(eboot, SORT);
  const sorts = sort === null ? [] : callsOf(eboot, [sort]);
  const lobbySorts = sort === null ? [] : callsOf(lobby, [sort]);
  if (
    sort === null ||
    sorts.length !== SORT_CALLS.eboot ||
    lobbySorts.length !== SORT_CALLS.lobby
  ) {
    return "this game's sort of the pouch doesn't match";
  }
  // The panels: a count of the pouch, then the box's (the call most counts have after them).
  const after = (at: number) => {
    const targets: number[] = [];
    for (let k = 1; k <= PANEL_REACH && inCode(lobby, at + k * 4); k++) {
      const w = wordAt(lobby, at + k * 4);
      if (w >>> 26 === 3) targets.push(jumpTarget(w, at + k * 4));
    }
    return targets;
  };
  const counts = callsOf(lobby, [count]);
  const tally = new Map<number, number>();
  for (const at of counts)
    for (const t of new Set(after(at))) tally.set(t, (tally.get(t) ?? 0) + 1);
  const box = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
  const panels = counts.filter((at) => box !== undefined && after(at).includes(box));
  if (panels.length !== PANEL_CALLS) return "this game's item panels don't match";
  const ebootAfter = (at: number) => {
    const targets: number[] = [];
    for (let k = 1; k <= PANEL_REACH && inCode(eboot, at + k * 4); k++) {
      const w = wordAt(eboot, at + k * 4);
      if (w >>> 26 === 3) targets.push(jumpTarget(w, at + k * 4));
    }
    return targets;
  };
  const ebootPanels = callsOf(eboot, [count]).filter(
    (at) => box !== undefined && ebootAfter(at).includes(box),
  );
  if (ebootPanels.length !== EBOOT_PANEL_CALLS)
    return "this game's counts with the box's don't match";
  const spend = leaf(lobby, SPEND);
  const spends = spend === null ? [] : callsOf(lobby, [spend]);
  if (spend === null || spends.length !== SPEND_CALLS)
    return "this game's smithy spend doesn't match";
  const noBullets = leaf(eboot, NO_BULLETS);
  const warnings = noBullets === null ? [] : callsOf(lobby, [noBullets]);
  if (noBullets === null || warnings.length !== NO_BULLETS_CALLS)
    return "this game's check for bullets doesn't match";
  return {
    count,
    room,
    free,
    take,
    sort,
    spend,
    noBullets,
    ebootCalls: [
      ...sorts.map((call) => ({ call, target: sort })),
      ...ebootPanels.map((call) => ({ call, target: count })),
    ],
    calls: [
      ...lobbySorts.map((call) => ({ call, target: sort })),
      ...rooms.map((call) => ({ call, target: room })),
      ...frees.map((call) => ({ call, target: free })),
      ...takes.map((call) => ({ call, target: take })),
      ...panels.map((call) => ({ call, target: count })),
      ...spends.map((call) => ({ call, target: spend })),
      ...warnings.map((call) => ({ call, target: noBullets })),
    ],
  };
}

/** Where `signature` (exact) is, once, in `code`; or null. */
function callsOfSignature(code: Code, signature: readonly number[]): number | null {
  let found: number | null = null;
  const end = code.segment.vaddr + code.segment.size - signature.length * 4;
  for (let at = code.segment.vaddr; at <= end; at += 4) {
    if (signature.every((w, k) => wordAt(code, at + k * 4) === w)) {
      if (found !== null) return null;
      found = at;
    }
  }
  return found;
}

function findStashing(code: Code): number | null {
  let found: number | null = null;
  const end = code.segment.vaddr + code.segment.size - STASHING.length * 4;
  for (let at = code.segment.vaddr; at <= end; at += 4) {
    if (STASHING.every((w, k) => (wordAt(code, at + k * 4) & STASHING_MASK[k]!) >>> 0 === w)) {
      if (found !== null) return null;
      found = at;
    }
  }
  return found;
}

/** A word to write: at `at`, the game's `from` becomes `to`. */
export interface Edit {
  at: number;
  from: number;
  to: number;
}

/**
 * game_task's delivery list's tail (EU 0x09B62818): count(list) and value(list), each over
 * the list's 24 entries, the reset of its page, and its class's destructor up to its load of
 * the class's vtable.
 */
const LIST_TAIL = { first: 0x0000, words: 43, hash: 0xed9a67d6 };
/** In it: the count's and value's bounds, their reads of the table, the vtable's lui. */
const TAIL_BOUNDS = [7, 29];
const TAIL_READS = [2, 16, 23];
const TAIL_VTABLE = 43;
/** The build's `move $s4, $a0` (in its fingerprint), the table's pointer: its zeroing's and its stores'. */
const BUILD_BASE = 9;
/** The draw's `addiu $s4, $v0, 0x796`: the page's first entry. */
const DRAW_PAGE = 0x24540796;
/** The list's table, at `+0x796` in the 0x810 bytes of its object, moved past them. */
const LIST_AT = 0x796;
const LIST_SIZE = 0x810;
const LIST_MOVED = LIST_SIZE;
const LIST_GROWN = LIST_SIZE + POUCH_MAX * 4;
/** game_task's factory makes the object: alloc(heap, `li $a1, size`), memset(…, `li $a2, size`), ctor(`li $a0, size`). */
const FACTORY_SIZES = [5, 6, 4].map((r) => (ADDIU << 26) | (r << 16));
const FACTORY_REACH = 24;
/** The picks' arrays grow from 24 words to `POUCH_MAX`. */
const FRAME_GROWTH = (POUCH_MAX - POUCH_GAME_SLOTS) * 4;

const withLow = (w: number, low: number) => ((w & 0xffff0000) | (low & 0xffff)) >>> 0;
const low16 = (w: number) => (w << 16) >> 16;

/**
 * What lets the delivery list and the picks (a Melynx's steal) take `POUCH_MAX` slots: their
 * bounds, which the blob writes, and the words that give their arrays room. The list's table
 * moves from `+0x796` to `+0x810`, the object's old end, in the build (its pointer), the
 * count, the value and the draw; its class allocates `LIST_GROWN` bytes. Each pick's frame
 * grows by the array's 24 more words (the array is its frame's top; the saved registers
 * are below it).
 */
function findHandIns(
  code: Code,
  starts: ReadonlyMap<number, number>,
): { bounds: number[]; edits: Edit[] } | string {
  const edits: Edit[] = [];
  const edit = (at: number, to: number) => edits.push({ at, from: wordAt(code, at), to });
  const build = starts.get(DELIVERY_BUILD)!;
  const tail = leaf(code, LIST_TAIL);
  const draws: number[] = [];
  const end = code.segment.vaddr + code.segment.size;
  for (let at = code.segment.vaddr; at < end; at += 4) {
    if (wordAt(code, at) === DRAW_PAGE) draws.push(at);
  }
  if (tail === null || draws.length !== 1) {
    return "this game's delivery list doesn't match";
  }
  const [hi, lo] = [wordAt(code, tail + TAIL_VTABLE * 4), wordAt(code, tail + TAIL_VTABLE * 4 + 4)];
  if (hi >>> 16 !== 0x3c02 || lo >>> 16 !== 0x2442)
    return "this game's delivery list doesn't match";
  // The factory's branch for the list's class: its sizes, then the class's vtable.
  const branches: number[][] = [];
  for (let at = code.segment.vaddr; at < end - FACTORY_REACH * 4; at += 4) {
    if (wordAt(code, at) !== (FACTORY_SIZES[0]! | LIST_SIZE)) continue;
    const span = Array.from({ length: FACTORY_REACH }, (_, k) => at + k * 4);
    const vt = span.findIndex((a) => wordAt(code, a) === hi && wordAt(code, a + 4) === lo);
    if (vt < 0) continue;
    const sizes = FACTORY_SIZES.map((w) =>
      span.slice(0, vt).filter((a) => wordAt(code, a) === (w | LIST_SIZE)),
    );
    if (sizes.some((s) => s.length !== 1))
      return "this game's delivery list's object doesn't match";
    branches.push(sizes.map((s) => s[0]!));
  }
  if (branches.length !== 1) return "this game's delivery list's object doesn't match";
  for (const at of branches[0]!) edit(at, withLow(wordAt(code, at), LIST_GROWN));
  edit(build + BUILD_BASE * 4, (ADDIU << 26) | (4 << 21) | (20 << 16) | (LIST_MOVED - LIST_AT));
  for (const k of TAIL_READS) {
    const w = wordAt(code, tail + k * 4);
    edit(tail + k * 4, withLow(w, (w & 0xffff) + LIST_MOVED - LIST_AT));
  }
  edit(draws[0]!, withLow(DRAW_PAGE, LIST_MOVED));
  // The picks' frames: `addiu $sp, $sp, -size` first, `+size` last.
  for (const [eu, words] of [
    [PICK_ITEM, 133],
    [PICK_LISTED, 113],
  ] as const) {
    const start = starts.get(eu)!;
    const enter = wordAt(code, start);
    const leave = wordAt(code, start + (words - 1) * 4);
    if (enter >>> 16 !== 0x27bd || leave >>> 16 !== 0x27bd || low16(enter) !== -low16(leave)) {
      return "this game's random picks of a pouch slot don't match";
    }
    edit(start, withLow(enter, low16(enter) - FRAME_GROWTH));
    edit(start + (words - 1) * 4, withLow(leave, low16(leave) + FRAME_GROWTH));
  }
  return { bounds: TAIL_BOUNDS.map((k) => tail + k * 4), edits };
}

/** The bounds as the blob's table: (address, the game's word) pairs, 0 last. */
function boundTable(code: Code, sites: readonly number[]): Buffer {
  const table = Buffer.alloc((sites.length * 2 + 1) * 4);
  sites.forEach((at, k) => {
    table.writeUInt32LE(at, k * 8);
    table.writeUInt32LE(wordAt(code, at), k * 8 + 4);
  });
  return table;
}

/** Moves each load of W, and its lui, in `buf` (a file whose code is `segment`). */
function moveLoads(buf: Buffer, segment: Segment, loads: readonly WLoad[]) {
  const at = segmentOffset(segment);
  for (const { load, lui } of loads) {
    const l = buf.readUInt32LE(at(load));
    const low = (l << 16) >> 16;
    if (low === GAME_LOW || low === GAME_LOW + 2) {
      const moved = MOVED_LOW + (low - GAME_LOW);
      buf.writeUInt32LE(((l & 0xffff0000) | moved) >>> 0, at(load));
    }
    const u = buf.readUInt32LE(at(lui));
    if ((u & 0xffff) === 7) buf.writeUInt32LE(((u & 0xffff0000) | 6) >>> 0, at(lui));
  }
}

/** Writes the move into the EBOOT and `game_task` (the bounds are the blob's). */
export function movePouch(
  eboot: Buffer,
  gameTask: Buffer,
  gameTaskBase: number,
  sites: PouchSites,
): void {
  const segment = codeSegment(eboot)!;
  const ori = segmentOffset(segment)(sites.ori);
  if (
    eboot.readUInt32LE(ori) ===
    ((ORI << 26) | (1 << 21) | (1 << 16) | (POUCH_GAME_AT & 0xffff)) >>> 0
  ) {
    eboot.writeUInt32LE(((ORI << 26) | (1 << 21) | (1 << 16) | (POUCH_AT & 0xffff)) >>> 0, ori);
  }
  // START's Combine names its items from W in town too: no branch, and no P in its delay slot.
  const combine = segmentOffset(segment)(sites.combine);
  eboot.writeUInt32LE(0, combine);
  eboot.writeUInt32LE(0, combine + 4);
  moveLoads(eboot, segment, sites.eboot.loads);
  moveLoads(
    gameTask,
    { offset: 0, vaddr: gameTaskBase, size: gameTask.length },
    sites.gameTask.loads,
  );
  for (const { at, from, to } of sites.wide) {
    if (gameTask.readUInt32LE(at - gameTaskBase) === from)
      gameTask.writeUInt32LE(to, at - gameTaskBase);
  }
}

const title = (slots: number) => (slots ? "More pouch slots (testing)" : "More pouch slots");

const report = (slots: number, applied: boolean, why?: string): Report => ({
  title: title(slots),
  notes: [
    applied
      ? `${slots ? `The item pouch has ${slots} slots` : "The Guild perks Belt Pouch, Field Satchel and Bottomless Pouch give the item pouch 8 more slots each, up to 48"}: the item bar goes through them all in a quest, the pouch's lists page through them in town, and shops sell into any of them.`
      : `Not on this disc: ${why ?? "the code loader isn't on it"}.`,
  ],
  lines: [],
  summary: applied
    ? slots
      ? `Pouch slots: ${slots} (testing)`
      : "Pouch slots: from the Guild perks"
    : "Pouch slots: not applied",
});

/**
 * The feature: the pouch's slots from the Guild perks (`slots` 0), or for testing `slots`
 * slots for every save (a multiple of 8, 24 to `POUCH_MAX`).
 */
export function pouchSlots(slots: number): LoaderFeature {
  return {
    title: title(slots),
    prepare: ({ game, edits, sites }) => {
      if (slots && (slots % 8 !== 0 || slots < POUCH_GAME_SLOTS || slots > POUCH_MAX)) {
        return `${slots} isn't a multiple of 8 from ${POUCH_GAME_SLOTS} to ${POUCH_MAX}`;
      }
      const found = findPouchSites(game);
      if (typeof found === "string") return found;
      if (typeof sites === "string") return sites;
      const questLoad = findQuestLoadSites(
        game.eboot,
        sites.segment,
        game.lobbyTask.ovl.reader.buf,
        game.lobbyTask.ovl.loadBase,
        game.gameTask.ovl.reader.buf,
        game.gameTask.ovl.loadBase,
      );
      if (typeof questLoad === "string") return questLoad;
      // The town's frame, whose town object says when the hunter is free.
      const town = findTownSites(game.lobbyTask);
      if (typeof town === "string") return town;
      const townFrame = town.calls[0]!;
      const shop = findShopSites(game);
      if (typeof shop === "string") return shop;
      const segment = codeSegment(game.eboot)!;
      return {
        objects: decodeObjects(POUCH_SLOTS_OBJECTS),
        externs: {
          rf_pouch_slots: slots,
          rf_pouch_stashing: found.stashing,
          rf_pouch_ori: found.ori,
          rf_pouch_restore: found.restore.target,
          rf_pouch_unlend: found.unlend[0]!.target,
          rf_pouch_unlend_school: found.unlend[1]!.target,
          rf_pouch_town: townFrame.target,
          rf_pouch_count: shop.count,
          rf_pouch_room_of: shop.room,
          rf_pouch_free: shop.free,
          rf_pouch_take: shop.take,
          rf_pouch_sort: shop.sort,
          rf_pouch_spend: shop.spend,
          rf_pouch_no_bullets: shop.noBullets,
        },
        data: {
          rf_pouch_eboot: boundTable({ buf: game.eboot, segment }, found.eboot.bounds),
          rf_pouch_quest: boundTable(overlayCode(game), found.gameTask.bounds),
        },
        questLoad,
        calls: [
          { ...found.header, site: "rf_pouch_header_site" },
          found.restore,
          ...found.unlend,
          townFrame,
          ...shop.calls.map((c) => ({ ...c, overlay: game.lobbyTask })),
          ...shop.ebootCalls,
        ],
        finish: (applied) => {
          if (applied) {
            movePouch(
              edits.eboot(),
              edits.overlay(game.gameTask),
              game.gameTask.ovl.loadBase,
              found,
            );
          }
          return report(slots, applied);
        },
      };
    },
  };
}
