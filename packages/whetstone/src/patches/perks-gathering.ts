/**
 * Guild perks' gathering track (`guild.perks`): Master Surveyor and the
 * Forager tree. The blob code is `blob/perks-gathering.c`; this finds what
 * it needs per disc.
 *
 * What the game does (EU; the JP (FUC) disc has the same code at lower
 * addresses; every address here is found by signature on both):
 *
 * - The hunter's hand gather completes in one `game_task` function (EU
 *   0x09AAAA40). It takes the first node the hunter stands in of the
 *   hunter's area
 *   (`get_area_nodes(quest, hunter + 0x29A)`, EU 0x08869570), rolls the
 *   node's item with `jal roll(quest, index)` (EU 0x08870AC4) and counts the
 *   gather down at node `+0x12` (u16 gathers left; 0xFF endless), with the
 *   pacing count at `+0x16`.
 * - The node is 24 bytes: x, y, z, radius at +0..+0xC; item table index at
 *   +0x10 (low 15 bits); gathers at +0x12; kind at +0x14 (0 hand, 3 mine, 4
 *   bug); its second count at +0x16. Lists end at x == -1.0.
 * - The roll gets the node's weighted table with
 *   `table(quest, index)` (EU 0x08869750, called from the roll at +8). The
 *   table is `{u16 chance, u16 item}` pairs ending 0xFFFF; the picker sums
 *   the chances and takes the RNG's value modulo their sum (EU 0x0887265C),
 *   so a rare entry's odds rise when its chance does.
 * - The quest object is the global (EU 0x08A62C7C), and the HUD object's
 *   hunter at `+0x530`. The node's stage is the hunter's `+0x29A`.
 *
 * The hand roll's call is hook 8's site: the blob biases the table in place
 * (Keen Eye and Forager's Luck), lets the game's roll pick, then puts it
 * back. Master Surveyor and the "+1 gather" perks watch the current area's
 * nodes on the quest frame hook, so they cover tool gathers too (Master
 * Surveyor) and hand gathers (the Forager tree).
 */
import type { LoadedOverlay } from "../game/load.js";
import { findCarveTest } from "./carve.js";
import type { HookCall } from "./game-hooks.js";
import {
  findUnique,
  hiLo,
  jumpTarget,
  masked,
  maskImmediates,
  type Segment,
  word,
} from "./mips.js";

/**
 * The hand gather completion (EU 0x09AAAA40), every immediate masked: its
 * prologue, the quest's `lui`/`lw`, `lhu $5, 0x29A($s3)` and
 * `jal get_area_nodes` with the quest in its delay slot.
 */
export const HAND_GATHER_SIGNATURE = masked([
  0x27bdffe0, 0xafbf001c, 0xafb30018, 0xafb20014, 0xafb10010, 0xafb0000c, 0x00809821, 0x3c0208a6,
  0x96650000, 0x0c000000, 0x8c440000, 0x00408021, 0x56000003, 0xc6030000, 0x1000008a, 0x3402ffff,
  0x3c02bf80, 0x44823000,
]);
/** In it: the quest global's `lui` and `lw`, the `jal get_area_nodes`, and the roll's `jal`. */
export const QUEST_LUI = 0x1c;
export const QUEST_LW = 0x28;
export const NODES_CALL = 0x24;
const ROLL_CALL = 0xe8;
/** The roll's `andi $5, $3, 0x7FFF`, in its delay slot. */
const ROLL_INDEX = 0x30657fff;
/** The roll's `jal table(quest, index)` and its `andi $5, $5, 0xFFFF` delay slot. */
const TABLE_CALL = 8;
const TABLE_INDEX = 0x30a5ffff;

/**
 * The stage's action-zone test (EU 0x09AA6A18), every immediate masked: the
 * hunter's position against the stage's zone list (24 bytes each: u16 kind
 * at +2, x, y, z, radius at +4..+0x10), returning the kind of the zone the
 * hunter stands in, or 0. Kind 0x17 is a fishing spot: the item-use action
 * starts the cast (action 0x4F) on it, and 33 of the 35 stages with a fish
 * table have one. The cue only asks; it changes nothing.
 */
export const ZONE_TEST_SIGNATURE = masked([
  0x27bdffd0, 0xafbf001c, 0xafb40018, 0xafb30014, 0xafb20010, 0xafb1000c, 0xafb00008, 0x3c0209a5,
  0x8c42f060, 0x0080a021, 0x00a09821, 0x8c440000, 0x00c09021, 0x8c990000, 0x8f390028, 0x0320f809,
  0x00e08821, 0x8c500010,
]);

/** In it: the stage manager global's `lui` and `lw`. */
const ZONE_STAGE_LUI = 0x1c;
const ZONE_STAGE_LW = 0x20;

/** The track's externs on a disc without its code: the blob has the track either way. */
export const GATHERING_OFF: Record<string, number> = {
  rf_perks_gathering: 0,
  rf_gathering_nodes: 0,
  rf_gathering_table: 0,
  rf_gathering_quest: 0,
  rf_gathering_game_task: 0,
};

export interface Gathering {
  calls: HookCall[];
  externs: Record<string, number>;
  /** What's left out of the track while the rest is in. */
  notes: string[];
}

/** The gathering track's call and externs, or why they can't be found. */
export function prepareGathering(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  segment: Segment,
): Gathering | string {
  const mismatch = "this game's gathering code doesn't match";
  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const [hand] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [HAND_GATHER_SIGNATURE],
    maskImmediates,
  );
  if (hand == null) return mismatch;
  const at = hand - loadBase;

  if (word(game, at + NODES_CALL) >>> 26 !== 0x03) return mismatch;
  const nodes = jumpTarget(word(game, at + NODES_CALL), hand + NODES_CALL);
  const lui = word(game, at + QUEST_LUI);
  const lw = word(game, at + QUEST_LW);
  if (lui >>> 26 !== 0x0f || lw >>> 26 !== 0x23) return mismatch;
  const quest = hiLo(lui, lw);

  const call = hand + ROLL_CALL;
  if (word(game, at + ROLL_CALL) >>> 26 !== 0x03) return mismatch;
  if (word(game, at + ROLL_CALL + 4) !== ROLL_INDEX) return mismatch;
  const roll = jumpTarget(word(game, at + ROLL_CALL), call);

  const rollAt = segment.offset + (roll - segment.vaddr);
  if (
    roll < segment.vaddr ||
    rollAt + 16 > segment.offset + segment.size ||
    word(vanillaEboot, rollAt) >>> 26 !== 0x09 ||
    word(vanillaEboot, rollAt + TABLE_CALL) >>> 26 !== 0x03 ||
    word(vanillaEboot, rollAt + TABLE_CALL + 4) !== TABLE_INDEX
  ) {
    return mismatch;
  }
  const table = jumpTarget(word(vanillaEboot, rollAt + TABLE_CALL), roll + TABLE_CALL);

  const externs: Record<string, number> = {
    rf_gathering_nodes: nodes,
    rf_gathering_table: table,
    rf_gathering_quest: quest,
    rf_gathering_game_task: loadBase,
  };
  const notes: string[] = [];
  // The fishing spot test is only for the cue: without it, the cue skips fishing.
  const [zones] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [ZONE_TEST_SIGNATURE],
    maskImmediates,
  );
  if (zones != null) {
    externs.rf_fishing_zone = zones;
    // Its `lui`/`lw` of the stage manager: the cue asks only once there is one.
    const z = zones - loadBase;
    externs.rf_fishing_stage = hiLo(word(game, z + ZONE_STAGE_LUI), word(game, z + ZONE_STAGE_LW));
  } else notes.push(`The Gathering icon doesn't show at fishing spots: ${mismatch}.`);
  // The carve test is only for the cue too: without it, ○'s cue shows where ○ carves.
  const carves = findCarveTest(gameTask);
  if (typeof carves === "string")
    notes.push(`Hiding the Gathering icon by a carve isn't in: ${carves}.`);
  else Object.assign(externs, carves);

  return { calls: [{ call, target: roll, overlay: gameTask }], externs, notes };
}
