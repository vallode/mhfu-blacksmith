/**
 * Early Tigrex (`quests.earlyTigrex`): once Sinking Feeling (Village 1★) has
 * been cleared with its Tigrex hunted, the Village Chief asks, when Absolute
 * Power (Village 5★, the Tigrex Urgent Quest) is posted, whether she should
 * count it as cleared. The blob code is `blob/early-tigrex.c`; this finds what
 * it calls and reads on each disc.
 *
 * What the game does (EU; lobby_task and the EBOOT):
 *
 * - A quest's clear keeps only its bit in the save's cleared list,
 *   `set_cleared(save, id)` (EU 0x0884FE10). The Village's level is read
 *   from those bits, the highest Urgent Quest cleared (lobby_task EU
 *   0x09A87680: 10302 is level 3, 5★, and 10401 level 4, 6★), as is
 *   everything after it (the elder dragons' quests ask for 10401 cleared).
 *   The clear also sets a bit of a word of first-clear notices (save
 *   +0x696E4, bit 6 for 10401), which nothing but the notice reads.
 * - The quest counter is the town's object + 0x9E5C (the town is
 *   `*0x09B22D70`, which is also its talk). As its talk begins (state 0) it
 *   builds the boards: the Village's (EU 0x09A89498, for its kinds 0 and 1;
 *   0 is the Village Chief) puts the level's Urgent Quest at `+0x8C8` once
 *   its key quests are cleared (10401 at level 3). Then (state 2) it runs
 *   her greeting, a routine (EU 0x09A87508) called once a frame from one
 *   place that shows the talk's page and returns 1 once it's answered; its
 *   step at `+0x67` is 0 on its first frame.
 * - The talk shows the page `+0x3C` of its message (`+0x2C`, a header whose
 *   second word is its pages, {kind, offset}, from the bank at `+0x12D8C`),
 *   `+0x3E` pages long, `+0x34` characters of it so far. Kind 1 is a
 *   question (her "Would you like to give it a try?"), drawn with Yes and
 *   No; `+0x38` is the answer, 0 Yes. Its step returns 1 on ×.
 *
 * The blob takes the greeting's call (hook 8): for the Chief, with the hunt
 * noted, Absolute Power posted and not cleared, the message is pointed at its
 * own pages, a question last, and the game's routine shows each. Yes is the
 * game's `set_cleared(save, 10401)` and the Village board built again.
 */
import { decodeObjects } from "../blob/link.js";
import { EARLY_TIGREX_OBJECTS } from "../blob/early-tigrex-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { LoaderCall } from "./game-hooks.js";
import type { Report } from "../report.js";
import { CLEARED_MISMATCH, CLEARED_SIGNATURE, readsClearedBits } from "./perks-gates.js";
import { SET_WORDS } from "./shared-urgents.js";
import {
  codeSegment,
  codeWordsOr0,
  findAllInSegment,
  findUnique,
  jalsTo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  masked,
  maskWord,
  op,
  type Segment,
  segmentOffset,
  word,
} from "./mips.js";

const TITLE = "Early Tigrex";

/** Her greeting (EU 0x09A87508), its first 32 words, `maskWord`ed. */
export const GREETING = [
  0x27bdfff0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x00808821, 0x3c0209b2, 0x8c442d70, 0x9485003c,
  0x0e6a7d08, 0x2490002c, 0xae020004, 0x3c0209b2, 0x96050010, 0x0e6a7d20, 0x8c442d70, 0x82240067,
  0x24030001, 0x10830006, 0x00000000, 0x50800003, 0x24830001, 0x10000015, 0x00001021, 0xa2230067,
  0x3c03089d, 0x8208000c, 0x8c64bbec, 0x8e050004, 0x8e060008, 0x0e20c257, 0x00403821, 0xa202000e,
] as const;
/** Its words that hold the offsets the blob uses, as they must be. */
const GREETING_EXACT: Record<number, number> = {
  /** `lhu $a1, 0x3c($a0)`: the talk's page. */
  7: 0x9485003c,
  /** `addiu $s0, $a0, 0x2c`: its message, the fields after it from `$s0`. */
  9: 0x2490002c,
  /** `lb $a0, 0x67($s1)`: the greeting's step. */
  15: 0x82240067,
  /** `lb $t0, 0xc($s0)`: the answer, `+0x38`. */
  25: 0x8208000c,
  /** `lw $a2, 8($s0)`: the characters shown, `+0x34`. */
  28: 0x8e060008,
};
/** It reads the town's global twice, before the page text call and before the page kind call. */
const TOWN_LUI = 5;
const TOWN_LW = 6;
const TOWN_LUI_AGAIN = 11;
const TOWN_LW_AGAIN = 14;
const PAGE_TEXT = 8;
const PAGE_KIND = 13;
/** `lw $a0, lo($v0)`, the town's global read. */
const LW_A0_V0 = 0x8c44;

/**
 * The counter's call of it (state 2), the words after: `move $a0, $s1`, then
 * on 1 a sound and `lh $v0, 0x8ca($s1)`, then `lb $v0, 0x69($s1)` (its kind).
 */
export const SITE = [
  null,
  0x02202021,
  0x304300ff,
  0x24020001,
  null,
  0x00000000,
  0x02002021,
  null,
  0x24050009,
  0x862208ca,
  null,
  0x82220069,
] as const;

/** `lhu $v0, 0x3e($a0)`: the page text's bound, the talk's page count, its fourth word. */
const PAGE_COUNT = 0x9482003e;
/** The page getter's `lui $v0, 1` and `lw $v0, 0x2d8c($v0)`: the bank at `+0x12d8c`. */
const BANK_WORDS = [0x3c020001, 0x8c422d8c] as const;
const GETTER_BYTES = 0x60;

/** The board builders' start, the Village's and the Guild's alike: `sh $zero, 0x8c8($a0)` is the posted Urgent Quest. */
export const BUILDER = [
  0x27bdffd0, 0xafbf002c, 0xafb70028, 0xafb60024, 0xafb50020, 0xafb4001c, 0xafb30018, 0xafb20014,
  0xafb10010, 0xafb0000c, 0xa48008c8, 0xa48008ca, 0x0080a021,
] as const;
/** `li $v1, 10401`: the Village's posts Absolute Power. */
const POSTS_ABSOLUTE_POWER = 0x240328a1;
const BUILDER_BYTES = 0x400;

/** `set_cleared(save, id)` (EU 0x0884FE10), every immediate masked; the bit's write checked apart. */
export const SET_CLEARED = masked([
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x0e213f71, 0x00808021, 0x3044ffff, 0x3403ffff, 0x50830011,
  0x8fbf000c, 0x04810004, 0x3083001f, 0x50600003, 0x3065ffff, 0x2463ffe0, 0x3065ffff, 0x3083ffff,
  0x7c637940, 0x00031880, 0x00702021, 0x24030001, 0x00a32804,
]);

/** Where `set_cleared` was found, whether it sets the save's bit as it should. */
function setsClearedBit(eboot: Buffer, segment: Segment, set: number): boolean {
  const bit = segmentOffset(segment)(set + SET_CLEARED.length * 4);
  return SET_WORDS.every((w, k) => word(eboot, bit + k * 4) === w);
}

/** `set_cleared(save, id)`, or why not. */
export function findSetCleared(eboot: Buffer, segment: Segment): number | string {
  const [set] = findUnique(eboot, segment, [SET_CLEARED], maskImmediates);
  if (set == null || !setsClearedBit(eboot, segment, set))
    return "this EBOOT's quest clear doesn't match";
  return set;
}

export interface EarlyTigrex {
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** What the blob needs, or why not. */
export function findEarlyTigrex(eboot: Buffer, lobbyTask: LoadedOverlay): EarlyTigrex | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const at = codeWordsOr0(code, base);
  const town = { offset: 0, vaddr: base, size: code.length };
  const chief = "this game's Village Chief doesn't match";

  const [greeting] = findUnique(code, town, [GREETING.map(maskWord)]);
  if (greeting == null) return chief;
  for (const [k, w] of Object.entries(GREETING_EXACT))
    if (at(greeting + Number(k) * 4) !== w) return chief;
  const lw = (k: number) => at(greeting + k * 4);
  if (lw(TOWN_LW) >>> 16 !== LW_A0_V0 || lw(TOWN_LW_AGAIN) >>> 16 !== LW_A0_V0) return chief;
  const global = luiLwAddress(lw(TOWN_LUI), lw(TOWN_LW));
  if (luiLwAddress(lw(TOWN_LUI_AGAIN), lw(TOWN_LW_AGAIN)) !== global) return chief;

  // The talk's page count and bank, from what her greeting calls.
  const pageText = jumpTarget(lw(PAGE_TEXT), greeting + PAGE_TEXT * 4);
  if (at(pageText + 12) !== PAGE_COUNT) return chief;
  const pageKind = jumpTarget(lw(PAGE_KIND), greeting + PAGE_KIND * 4);
  const getterCall = at(pageKind + 8);
  if (op(getterCall) !== 3) return chief;
  const getter = jumpTarget(getterCall, pageKind + 8);
  let bank = false;
  for (let pc = getter; pc < getter + GETTER_BYTES && !bank; pc += 4)
    bank = at(pc) === BANK_WORDS[0] && at(pc + 12) === BANK_WORDS[1];
  if (!bank) return chief;

  // Its one call, from the counter.
  const sites = jalsTo(code, town, greeting);
  if (sites.length !== 1) return chief;
  const site = sites[0]!;
  if (!SITE.every((w, k) => w === null || at(site + k * 4) === w)) return chief;

  // The Village's board builder: of the two, the one that posts Absolute Power.
  const posts = (pc: number) => {
    for (let q = pc; q < pc + BUILDER_BYTES; q += 4)
      if (at(q) === POSTS_ABSOLUTE_POWER) return true;
    return false;
  };
  const builders = findAllInSegment(code, town, BUILDER).filter(posts);
  if (builders.length !== 1) return "this game's Village board doesn't match";

  const segment = codeSegment(eboot);
  if (!segment) return "the EBOOT isn't an ELF";
  // Both in one pass: set_cleared, and quest_cleared as the Guild perks' gates find it.
  const [set, cleared] = findUnique(
    eboot,
    segment,
    [SET_CLEARED, CLEARED_SIGNATURE],
    maskImmediates,
  );
  if (set == null || !setsClearedBit(eboot, segment, set))
    return "this EBOOT's quest clear doesn't match";
  if (cleared == null || !readsClearedBits(eboot, segment, cleared)) return CLEARED_MISMATCH;

  return {
    externs: {
      rf_tigrex_town: global,
      rf_tigrex_build: builders[0]!,
      rf_tigrex_set: set,
      rf_tigrex_cleared: cleared,
    },
    calls: [{ call: site, target: greeting, site: "rf_tigrex_site", overlay: lobbyTask }],
  };
}

export const earlyTigrexObjects = () => decodeObjects(EARLY_TIGREX_OBJECTS);

export const earlyTigrexReport = (): Report => ({
  title: TITLE,
  notes: [
    "Clear Sinking Feeling (Village 1★) with its Tigrex hunted and, once Absolute Power (Village 5★) is posted, the Village Chief offers to count it as cleared, opening Village 6★.",
  ],
  lines: [],
  summary: "Early Tigrex: the Village Chief offers to count Absolute Power",
});

export const earlyTigrex: LoaderFeature = {
  title: TITLE,
  on: (settings) => settings["quests.earlyTigrex"],
  prepare: ({ game }) => {
    const found = findEarlyTigrex(game.eboot, game.lobbyTask);
    if (typeof found === "string") return found;
    return { ...found, objects: earlyTigrexObjects(), report: earlyTigrexReport() };
  },
};
