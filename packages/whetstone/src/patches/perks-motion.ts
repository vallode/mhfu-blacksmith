/**
 * Guild perks: the elders' Lores and the five Field Guides (carving is
 * quicker), and Forager (gathering by hand is quicker). The blob code is
 * `blob/perks-motion.c`; this finds the game's carve and gather action code,
 * its carve spot lookup and the species of every carve list per disc.
 *
 * What the game does (EU addresses; found by signature on the JP (FUC) disc
 * too):
 *
 * - `game_task`'s carve/gather action update (EU 0x09AA0D08) runs every
 *   frame. On its first frame it sets the item timer (`hunter + 0x414`, u32)
 *   to 60 and starts the motion; the hunter leaves the action only when the
 *   item has come and the motion ended. Its subtype dispatch starts the
 *   carve motions at two `jal` calls (`+0xD0` for action 124, `+0x1B4` for
 *   action 74), and its subtype 0/7 branch asks `has_skill(hunter, 0x8B)`,
 *   High Speed Gathering, at `+0xDC`. The skill sets the animator's playback
 *   rates (`hunter + 0x94` and `+0xD4`) to 2.6 for a hand gather (2.8 with a
 *   40-frame timer for a pick or bug net); a carve otherwise keeps 2.0 and
 *   60. The EBOOT's animator step (EU 0x088D5C7C) clamps those rates to at
 *   least 2.0 for the carve motions and keeps a higher one.
 * - The hunter's action id is the byte at `+0x299`: 71 is a hand gather, 74
 *   and 124 are carves (body and tail), 31 is running and 5 is putting the
 *   weapon away (the savestates in `.pilot/ram` read it there; `+0x1D4` is 0
 *   during these actions).
 * - `find_spot(quest, hunter)` (EU 0x0886CEA8) scans the 20-spot array
 *   behind the global at EU 0x09A4F060 (spots at +4, 0x20 bytes each) for
 *   the hunter's area (`+0x29A`), height band and distance. A carve spot's
 *   kind is 2 (`+0x14`) and its reward pointer number (`+0x10`) names its
 *   monster through the same tables the Trophy perks read.
 * - The run action (EU 0x09A9E188, action 31) sets its rates to 2.5 and
 *   moves the hunter by a constant 5.0 a frame along the hunter's matrix, not
 *   by animation root motion: two `lui $v1, 0x40A0` instructions build the
 *   vector (EU 0x09A9E374 and 0x09A9E3B4). Raising the rates alone would only
 *   spin the legs; Sprinter rewrites those two constants to 6.25 when it's
 *   owned. The sheathe action (EU 0x09A9C060, action 5) plays motions 0x3EA
 *   and 0x3EB at the rates and, on the next frame, starts the next action
 *   once the animator's running bit (`hunter + 0xBC` bit 0) clears, so a
 *   higher rate ends it sooner.
 *
 * The three hooks are calls in `game_task`, so they cost no code cave. The
 * blob sets the timer at the carve's motion start, answers High Speed
 * Gathering's check for Forager, and each quest frame raises the rates while
 * the carve, sheathe or run runs.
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
import { findRendererGlobal } from "./hitboxes.js";
import { findUnique, jumpTarget, maskWord, type Segment } from "./mips.js";

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/** High Speed Gathering's activation value (`has_skill`). */
export const HIGH_SPEED_GATHERING = 0x8b;

/**
 * The carve/gather action update's start, every immediate in its first
 * words that differs by disc masked: `addiu sp`/`sw` prologue, then the
 * hunter's local-player test.
 */
export const CARVE_ACTION_SIGNATURE = [
  0x27bdfff0, 0xafbf000c, 0xafb20008, 0xafb10004, 0xafb00000, 0x3c02089d, 0x8c43c438, 0x00809021,
  0x948401e6, 0x90630028, 0x24020001, 0x00831826,
].map(maskWord);

/**
 * `find_spot(quest, hunter)` (EU 0x0886CEA8): load the spot array, then the
 * constants its height band and radius checks use.
 */
export const FIND_SPOT_SIGNATURE = [
  0x3c0209a5, 0x8c42f060, 0x00003821, 0x24420004, 0x3c0342c8, 0x44832000, 0x3c034348, 0x44832800,
  0x3406ffff, 0x94430010, 0x50660023,
].map(maskWord);

/** The first carve motion's start (`jal`), in the subtype 0/1/6/7 branch. */
const TAIL_MOTION = 0xd0;
/** The High Speed Gathering check after it. */
const SKILL_CHECK = 0xdc;
/** The body carve motion's start (`jal`), in the subtype 3 branch. */
const BODY_MOTION = 0x1b4;
/** The skill check's delay slot: `li $a1, 0x8B`. */
const SKILL_CHECK_DELAY = 0x2405008b;
/** The motion starts' delay slot: `move $7, $zero`. */
const MOTION_DELAY = 0x00003821;

/**
 * The run action's start (EU 0x09A9E188), masked: its prologue and the
 * state/flag words that set the run's motion and 2.5 rates.
 */
export const RUN_ACTION_SIGNATURE = [
  0x27bdffd0, 0xafbf000c, 0xafb10008, 0xafb00004, 0x8c830614, 0x24020001, 0x00a08021, 0x34630004,
  0xac830614, 0x908301d5, 0x1062002b, 0x00808821,
].map(maskWord);
/** The two `lui $v1, 0x40A0` sites that build the run's 5.0-a-frame step. */
const RUN_SPEED_A = 0x1ec;
const RUN_SPEED_B = 0x22c;
const RUN_SPEED_WORD = 0x3c0340a0;
/** The renderer's followed hunter (`+0xA84`), as the tactician track reads it. */
const RENDERER_HUNTER = 0xa84;

export interface Motion {
  /** Hook 8's calls: the two motion starts, then High Speed Gathering's check. */
  calls: HookCall[];
  externs: Record<string, number>;
  /** The pointer-number to species table (`blob/perks-motion.c`). */
  data: Record<string, Buffer>;
  /** A perk the disc's code didn't allow, for the report. */
  notes: string[];
}

/**
 * The 1088-byte pointer-number to species table: every `bodytailshiny` index
 * names its row's emID, and the elders' code-picked pointers name theirs.
 * A pointer two rows share is left 0, so no perk claims the wrong monster.
 */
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

/** The Lores', the guides' and Forager's calls and externs, or why not. */
export function prepareMotion(
  vanillaEboot: Buffer,
  segment: Segment,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  hasSkill: number,
): Motion | string {
  const task = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  const at = (vaddr: number) => task.readUInt32LE(vaddr - base);
  const call = (vaddr: number): { call: number; target: number } | null => {
    const w = at(vaddr);
    return w >>> 26 === 0x03 ? { call: vaddr, target: jumpTarget(w, vaddr) } : null;
  };

  const [action] = findUnique(
    task,
    { offset: 0, vaddr: base, size: task.length },
    [CARVE_ACTION_SIGNATURE],
    maskWord,
  );
  if (action == null) return "this game's carve and gather animation code doesn't match";
  const tail = call(action + TAIL_MOTION);
  const body = call(action + BODY_MOTION);
  const skill = call(action + SKILL_CHECK);
  if (
    !tail ||
    !body ||
    !skill ||
    tail.target !== body.target ||
    at(action + TAIL_MOTION + 4) !== MOTION_DELAY ||
    at(action + BODY_MOTION + 4) !== MOTION_DELAY ||
    at(action + SKILL_CHECK + 4) !== SKILL_CHECK_DELAY ||
    skill.target !== hasSkill
  ) {
    return "this game's carve and gather animation code doesn't match";
  }

  const [spot] = findUnique(vanillaEboot, segment, [FIND_SPOT_SIGNATURE], maskWord);
  if (spot == null) return "this EBOOT's carve spot lookup doesn't match";

  const table = speciesTable(gameSub.ovl);
  if (typeof table === "string") return table;

  // Sprinter and Quick Sheathe read the hunter from the renderer each frame.
  const notes: string[] = [];
  let runA = 0;
  let runB = 0;
  const [run] = findUnique(
    task,
    { offset: 0, vaddr: base, size: task.length },
    [RUN_ACTION_SIGNATURE],
    maskWord,
  );
  if (
    run != null &&
    at(run + RUN_SPEED_A) === RUN_SPEED_WORD &&
    at(run + RUN_SPEED_B) === RUN_SPEED_WORD
  ) {
    runA = run + RUN_SPEED_A;
    runB = run + RUN_SPEED_B;
  } else {
    notes.push("Sprinter isn't in: this game's run code doesn't match.");
  }
  const renderer = findRendererGlobal(vanillaEboot, segment);
  if (typeof renderer === "string") {
    notes.push(`Sprinter and Quick Sheathe aren't in: ${renderer}.`);
  }

  return {
    calls: [
      { call: tail.call, target: tail.target, overlay: gameTask },
      { call: body.call, target: body.target, overlay: gameTask },
      { call: skill.call, target: skill.target, overlay: gameTask },
    ],
    externs: {
      rf_perks_motion: 1,
      rf_perks_motion_find_spot: spot,
      rf_perks_motion_run_a: runA,
      rf_perks_motion_run_b: runB,
      rf_perks_motion_camera: typeof renderer === "string" ? 0 : renderer,
      rf_perks_motion_hunter: RENDERER_HUNTER,
    },
    data: { rf_perks_motion_species: table },
    notes,
  };
}
