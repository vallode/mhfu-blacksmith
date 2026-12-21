/**
 * Ending a quest when the player wants to, on every disc: blob code
 * (`blob/quest-end.c`) on the quest frame and HUD hooks, and the START menu's,
 * whose Abandon Quest becomes End Quest once the quest is over. This checks
 * that the game's quest end is the one the blob steers, and finds what its
 * prompt and help are drawn with, per disc. The EBOOT isn't changed.
 *
 * What the game does (EU addresses; JP's code is the same, 8 bytes earlier):
 *
 * - The quest object (`*0x08A62C7C`, EU 0x09A05DC0 in a quest; the HUD
 *   object's `+0x1220`) runs a state machine once a frame (EU 0x0886B0E0,
 *   called from `game_task`): its byte `+0` is the state, `+1` the step in
 *   it, and `+0x710` a countdown in frames (30 a second). State 0 is the
 *   hunt. A quest that is completed goes to state 1 (one failed by fainting
 *   doesn't: state 0 returns -1 when byte `+6` is 6, and the game goes back on
 *   its own; nor does a hunt that runs out of time, byte `+6` 5):
 *   - step 0 shows the end message and sets the countdown to 150 (5 s,
 *     the "Quest Complete" banner);
 *   - step 1 counts it down, then picks the wait from the quest's flags
 *     (`+0x28`): 1800 frames with "Returning to village in 1 min.", or 600
 *     with "Returning to village in 20 secs." (gathering quests, seen in
 *     game; and a check of 0x08872B40's);
 *   - step 2 counts that down, then state 2 waits for every hunter of the
 *     party (in single player at once) and moves on to the reward screen.
 *   The hunter keeps control while the countdowns run: that's the time to
 *   carve.
 *   Online, state 2 is a party sync (step 0 sends the others a ready packet
 *   and sets its own bit in `+0x110`; their packets set theirs; step 1 waits
 *   for all four, empty places counting, or 3 minutes; step 2 likewise, a
 *   second round), so a hunter who ends early would wait there for the rest:
 *   the blob sets the bits for them, and they leave at once.
 * - The START menu works through them, but greys Abandon Quest (its row 10)
 *   and refuses it (EU 0x08849B6C, by the game's state, save `+0x2E`).
 */
import { decodeObjects } from "../blob/link.js";
import { QUEST_END_OBJECTS } from "../blob/quest-end-object.js";
import type { LoaderFeature } from "../mods.js";
import { MENU, type HookSites, type MenuSites } from "./game-hooks.js";
import { findTextExterns } from "./hud-text.js";
import { findSpriteExterns } from "./monster-hp.js";
import { findUnique, maskImmediates } from "./mips.js";
import { findHelpRect, findSoundExterns } from "./send-all.js";

/**
 * State 1's steps 0 and 1 (EU 0x0886B324), from step 0's test of the quest's
 * flags to step 1's choice of the wait. Words are compared with their
 * immediates masked (addresses differ between discs), except branches and
 * `li` constants, which must be the same.
 */
export const STEPS = [
  0x30420010, 0x50400002, 0x2402000c, 0x2402001a, 0x00021840, 0x3c02089b, 0x2442c5a0, 0x00431021,
  0x94450000, 0x3c02089d, 0x0e214547, 0x8c44c438, 0x00402821, 0x3c02089d, 0x0e20c1ef, 0x8c44bbec,
  0x82230001, 0x24020096, 0x24630001, 0xa2230001, 0x1000010c, 0xae220710, 0x2442ffff, 0x1c400109,
  0xae220710, 0x82230001, 0x3c020008, 0x24630001, 0xa2230001, 0x8e230028, 0x00621024, 0x50400030,
  0x24020708, 0x3c020020, 0x00621024, 0x50400013, 0x24020258, 0x0e21cad0, 0x02202021, 0x1440000e,
  0x00000000, 0x24020708, 0xae220710, 0x3c02089d, 0x8c44c438, 0x3c02089b, 0x0e214547, 0x9445c5a2,
  0x00402821, 0x3c02089d, 0x0e20c1ef, 0x8c44bbec, 0x100000ec, 0x00000000, 0x24020258, 0xae220710,
];
const BRANCH_OPS = new Set([0x01, 0x04, 0x05, 0x06, 0x07, 0x14, 0x15, 0x16, 0x17]);
const stepMask = (word: number): number => {
  const op = word >>> 26;
  if (BRANCH_OPS.has(op) || (op === 0x09 && ((word >>> 21) & 31) === 0)) return word >>> 0;
  return maskImmediates(word);
};
const SIGNATURE = STEPS.map(stepMask);

/**
 * State 2's party sync (EU 0x0886B654): the test that every hunter's ready bit
 * (the quest's `+0x110`, low 4 bits) is in. After End Quest online, the blob
 * sets these bits, so the hunter leaves without waiting; compared whole.
 */
export const SYNC = [0x8e230110, 0x2402000f, 0x3063000f, 0x50620005];

/** The blob's externs, or why it can't go in. */
export function findQuestEndExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
  menus: readonly MenuSites[],
): Record<string, number> | string {
  const [steps] = findUnique(vanillaEboot, sites.segment, [SIGNATURE], stepMask);
  if (steps == null) return "this EBOOT's quest end doesn't match";
  const [sync] = findUnique(vanillaEboot, sites.segment, [SYNC], (word) => word);
  if (sync == null) return "this EBOOT's party sync doesn't match";
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const helpRect = findHelpRect(vanillaEboot, sites.segment);
  if (helpRect == null) return "this EBOOT's help bar doesn't match";
  const sound = findSoundExterns(vanillaEboot, sites.segment);
  if (typeof sound === "string") return sound;
  const sprite = findSpriteExterns(vanillaEboot, sites.segment);
  if (!sprite) return "this EBOOT's HUD sprite code doesn't match";
  const abandon = menus.find((m) => m.menu === MENU.quest)?.abandon;
  if (!abandon) return "this EBOOT's Abandon Quest wasn't found";
  return {
    rf_abandon_id: abandon,
    rf_help_rect: helpRect,
    rf_sound: sound.rf_sound!,
    rf_sound_object: sound.rf_sound_object!,
    rf_window: text.rf_window!,
    rf_printer: text.rf_printer!,
    rf_print: text.rf_print!,
    ...sprite,
  };
}

export const questEndObjects = () => decodeObjects(QUEST_END_OBJECTS);

export const questEnd: LoaderFeature = {
  title: "Quest end",
  prepare: ({ game, sites, menus }) => {
    if (typeof sites === "string") return sites;
    const externs = findQuestEndExterns(game.eboot!, sites, menus);
    if (typeof externs === "string") return externs;
    const note =
      "After a quest there are two minutes to carve and gather; START → End Quest → Yes goes on to the rewards.";
    return {
      objects: questEndObjects(),
      externs,
      report: { title: "Quest end", notes: [note], lines: [], summary: `Quest end: ${note}` },
    };
  },
};
