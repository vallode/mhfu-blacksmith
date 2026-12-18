/**
 * Reward screen categories (baked in): tints each occupied quest reward cell's
 * 22x22 background by where it came from (Quest, Bonus, Capture, Break, Pact,
 * Elite) and draws a matching source label above the reward box for the
 * hovered slot.
 * The blob code is `blob/reward-colors.c`, on hook 8 (four calls) and the pad hook.
 *
 * What the game does (EBOOT code, EU addresses; matched by signature across discs):
 *
 * - `rewardRoll` (EU 0x0886F894) walks the quest's reward tables (`*(quest +
 *   0x5C)`), calling `rand(rng, 0)` at `rewardWalk - 0x2C` (EU 0x0886FEFC)
 *   before each draw (`(r & 0x1f) < (s8)$s0`, slot offset in `$s2`). Every
 *   quest with a main table (`0x8000`) lists it first; every table after it
 *   is `0x8001` (extra) or conditional (bonus).
 * - After the quest tables finish, `rewardRoll` calls `cap_break(quest)` at
 *   `rewardWalk + 0x11C` (EU 0x08870044), which fills slots 16..31 through
 *   `picker(list, &save[0x392 + slot*4])` (EU 0x088725F4) with `$s2` pointing
 *   at the break probability table (EU 0x089A7F64) for breaks and at the
 *   capture tables (EU 0x089A7F74+, +0x10 past break) for captures.
 * - Immediately after `cap_break` returns, `rewardRoll` selection-sorts slots
 *   0..15 and 16..31 ascending by item ID. The blob mirrors that exact sort
 *   right after `cap_break` returns so each slot keeps its category tag.
 * - `reward_draw` (EU 0x08824B14) calls `reward_grid` (EU 0x0882545C), which
 *   fills 32 black 22x22 cells (`x = 0xe8 + col * 0x1c`, `y = 0x2c + row *
 *   0x18`), makes one call (`0x08832b98(hud, 1)` at `grid + 0x248`), then
 *   draws the 32 item icons and cursor on top. Hooking that call paints the
 *   tinted cell backgrounds underneath the icons and draws the hovered slot's
 *   source label box beside the Zenny box (`x = 216, y = 4, w = 140, h = 24`).
 * - `reward_grid` ends with the same call with 0 (`0x08832b98(hud, 0)` at
 *   `grid + 0x648`), after the icons, the cursor and the item's lines, on
 *   every path. Hooking it stamps Poogie's snout over the rewards its luck
 *   made rarer (`blob/poogie.c` tells the blob each pick).
 */
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import { decodeObjects } from "../blob/link.js";
import { REWARD_COLORS_OBJECTS } from "../blob/reward-colors-object.js";
import type { LoaderPlan } from "../loader-plan.js";
import { notApplied, type Report } from "../report.js";
import type { HookSites, LoaderCall } from "./game-hooks.js";
import { FILL_SIGNATURE, WINDOW_SIGNATURE } from "./hud-text.js";
import {
  findUnique,
  hiLo,
  jumpTarget,
  luiLwAddress,
  maskImmediates,
  maskWord,
  type Segment,
  segmentWords,
} from "./mips.js";
import { PICKER_SIGNATURE, QUEST_REWARD_SIGNATURE } from "./poogie-luck.js";
import { REWARD_DRAW_SIGNATURE } from "./send-all.js";

/** Relative to `QUEST_REWARD_SIGNATURE` (`rewardWalk`, EU 0x0886FF28). */
const ROLL = {
  questLui1: -0xd8, // lui $v0, hi(quest global)
  questLw1: -0xd4, // lw $a0, lo(quest global)($v0)
  questLui2: -0xc4,
  questLw2: -0xc0,
  randCall: -0x2c, // jal rand (draw chance)
  capBreakArg: 0x118, // move $a0, $s5
  capBreakCall: 0x11c, // jal cap_break
  sort1Base: 0x130, // addiu $t2, $v1, 0x390
  sort1Limit: 0x148, // slti $at, $a3, 0x10
  sort1Cmp: 0x164, // slt $at, $a1, $a0
  sort2Base: 0x1bc, // addiu $t2, $v1, 0x3d0
  sort2Limit: 0x1d4, // slti $at, $a3, 0x20
  sort2Cmp: 0x1f0, // slt $at, $a1, $a0
} as const;

const ROLL_MASKED: readonly [number, number][] = [
  [ROLL.questLui1, 0x3c020000],
  [ROLL.questLw1, 0x8c440000],
  [ROLL.questLui2, 0x3c020000],
  [ROLL.questLw2, 0x8c440000],
  [ROLL.randCall, 0x0c000000],
  [ROLL.capBreakCall, 0x0c000000],
];

const ROLL_EXACT: readonly [number, number][] = [
  [ROLL.randCall + 4, 0x00002821], // move $a1, $zero
  [ROLL.randCall + 8, 0x3043ffff], // andi $v1, $v0, 0xffff
  [ROLL.randCall + 0x20, 0x0050082a], // slt $at, $v0, $s0
  [ROLL.capBreakArg, 0x02a02021], // move $a0, $s5
  [ROLL.capBreakCall + 4, 0x00000000], // nop
  [ROLL.sort1Base, 0x246a0390],
  [ROLL.sort1Limit, 0x28e10010],
  [ROLL.sort1Cmp, 0x00a4082a],
  [ROLL.sort2Base, 0x246a03d0],
  [ROLL.sort2Limit, 0x28e10020],
  [ROLL.sort2Cmp, 0x00a4082a],
];

/** Offsets inside `cap_break` (EU 0x08872444). */
const CAP = {
  breakLui: 0x108, // lui $s2, hi(breakProb)
  breakAddiu: 0x110, // addiu $s2, $s2, lo(breakProb)
  capLui: 0x158, // lui $s2, hi(capProb)
  capAddiu: 0x168, // addiu $s2, $s2, lo(capProb)
  pickerCall: 0x1b0, // jal picker
  pickerDelay: 0x1b4, // addiu $a1, $v0, 0x392
} as const;
const CAP_PROB_GAP = 0x10;
const CAP_PICKER_DELAY = 0x24450392;

/** Calls to `reward_grid` inside `reward_draw` (EU 0x08824B14). */
const DRAW_GRID_CALLS = [0x2ec, 0x34c, 0x3f0, 0x450] as const;

/** Offsets inside `reward_grid` (EU 0x0882545C), pinning the grid layout. */
const GRID = {
  comrade: 0x54, // lbu $v0, 0x1218($s5)
  x0: 0x60, // li $v0, 0xe8
  y0: 0x68, // li $v0, 0x2c
  rows: 0x70, // li $v0, 4
  cols: 0x74, // li $s4, 8
  cell: 0x200, // li $a3, 0x16
  fillCall: 0x21c, // jal opaqueFill
  stepX: 0x224, // addiu $v0, $s1, 0x1c
  stepY: 0x234, // addiu $v0, $s6, 0x18
  iconsCall: 0x248, // jal 0x08832b98(hud, 1)
  iconsArg: 0x24c, // li $a1, 1
  endCall: 0x648, // jal 0x08832b98(hud, 0)
  endArg: 0x64c, // move $a1, $zero
} as const;

const GRID_EXACT: readonly [number, number][] = [
  [GRID.comrade, 0x92a21218],
  [GRID.x0, 0x240200e8],
  [GRID.y0, 0x2402002c],
  [GRID.rows, 0x24020004],
  [GRID.cols, 0x24140008],
  [GRID.cell, 0x24070016],
  [GRID.stepX, 0x2622001c],
  [GRID.stepY, 0x26c20018],
  [GRID.iconsArg, 0x24050001],
  [GRID.endArg, 0x00002821],
];

export interface RewardColors {
  externs: Record<string, number>;
  /** Hook 8's calls, each with the site `blob/reward-colors.c` knows it by. */
  calls: {
    roll: LoaderCall;
    capBreak: LoaderCall;
    capPick: LoaderCall;
    grid: LoaderCall;
    gridEnd: LoaderCall;
  };
}

/** Finds the reward screen's category tracking and draw sites, or says why not. */
export function prepareRewardColors(
  vanillaEboot: Buffer,
  sites: HookSites,
  gameTask: Pick<OvlFile, "loadBase">,
): RewardColors | string {
  const { segment } = sites;
  const inSegment = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size;
  const at = segmentWords(vanillaEboot, segment);

  const [rewardWalk, picker, fill, windowFn] = findUnique(vanillaEboot, segment, [
    QUEST_REWARD_SIGNATURE,
    PICKER_SIGNATURE,
    FILL_SIGNATURE.map(maskWord),
    WINDOW_SIGNATURE,
  ]);
  const [draw] = findUnique(vanillaEboot, segment, [REWARD_DRAW_SIGNATURE], maskImmediates);
  if (rewardWalk == null || picker == null) return "this EBOOT's reward roll doesn't match";
  if (fill == null || windowFn == null) return "this EBOOT's HUD drawing code doesn't match";
  if (draw == null) return "this EBOOT's reward screen doesn't match";

  if (
    !inSegment(rewardWalk + ROLL.questLui1) ||
    !inSegment(rewardWalk + ROLL.sort2Cmp) ||
    !ROLL_MASKED.every(([off, w]) => maskImmediates(at(rewardWalk + off)) === w) ||
    !ROLL_EXACT.every(([off, w]) => at(rewardWalk + off) === w)
  ) {
    return "this EBOOT's reward roll layout doesn't match";
  }

  const quest1 = luiLwAddress(at(rewardWalk + ROLL.questLui1), at(rewardWalk + ROLL.questLw1));
  const quest2 = luiLwAddress(at(rewardWalk + ROLL.questLui2), at(rewardWalk + ROLL.questLw2));
  if (quest1 !== quest2) return "this EBOOT's quest global doesn't match";

  const rollCall = rewardWalk + ROLL.randCall;
  const capBreakCall = rewardWalk + ROLL.capBreakCall;
  const capBreak = jumpTarget(at(capBreakCall), capBreakCall);
  if (!inSegment(capBreak) || !inSegment(capBreak + CAP.pickerDelay)) {
    return "this EBOOT's capture/break reward code doesn't match";
  }
  if (
    maskImmediates(at(capBreak + CAP.breakLui)) !== 0x3c120000 ||
    maskImmediates(at(capBreak + CAP.breakAddiu)) !== 0x26520000 ||
    maskImmediates(at(capBreak + CAP.capLui)) !== 0x3c120000 ||
    maskImmediates(at(capBreak + CAP.capAddiu)) !== 0x26520000
  ) {
    return "this EBOOT's capture/break probability tables don't match";
  }
  const breakProb = hiLo(at(capBreak + CAP.breakLui), at(capBreak + CAP.breakAddiu));
  const capProb = hiLo(at(capBreak + CAP.capLui), at(capBreak + CAP.capAddiu));
  if (capProb - breakProb !== CAP_PROB_GAP) {
    return "this EBOOT's capture/break probability tables aren't laid out as expected";
  }
  const capPickCall = capBreak + CAP.pickerCall;
  if (
    at(capPickCall) >>> 26 !== 0x03 ||
    jumpTarget(at(capPickCall), capPickCall) !== picker ||
    at(capBreak + CAP.pickerDelay) !== CAP_PICKER_DELAY
  ) {
    return "this EBOOT's capture/break picker call doesn't match";
  }

  const found = findRewardGrid(vanillaEboot, segment, draw);
  if (typeof found === "string") return found;
  const { grid } = found;

  const gridCall = grid + GRID.iconsCall;
  const gridEndCall = grid + GRID.endCall;
  return {
    externs: {
      rf_game_task: gameTask.loadBase,
      rf_fill: fill,
      rf_window: windowFn,
      rf_reward_quest: quest1,
      rf_reward_cap_prob: capProb,
    },
    calls: {
      roll: {
        call: rollCall,
        target: jumpTarget(at(rollCall), rollCall),
        site: "rf_reward_roll_site",
      },
      capBreak: { call: capBreakCall, target: capBreak, site: "rf_reward_cap_break_site" },
      capPick: { call: capPickCall, target: picker, site: "rf_reward_cap_pick_site" },
      grid: {
        call: gridCall,
        target: jumpTarget(at(gridCall), gridCall),
        site: "rf_reward_grid_site",
      },
      gridEnd: {
        call: gridEndCall,
        target: jumpTarget(at(gridEndCall), gridEndCall),
        site: "rf_reward_grid_end_site",
      },
    },
  };
}

/**
 * `reward_grid` (EU 0x0882545C), from its four calls in `reward_draw` (`draw`,
 * found by `REWARD_DRAW_SIGNATURE`), with its layout checked; or why not.
 */
export function findRewardGrid(
  vanillaEboot: Buffer,
  segment: Segment,
  draw: number,
): { grid: number; calls: number[] } | string {
  const inSegment = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size;
  const at = segmentWords(vanillaEboot, segment);
  const calls = DRAW_GRID_CALLS.map((off) => draw + off);
  const gridTargets = calls.map((pc) => {
    if (!inSegment(pc)) return null;
    const w = at(pc);
    return w >>> 26 === 0x03 ? jumpTarget(w, pc) : null;
  });
  const grid = gridTargets[0];
  if (
    grid == null ||
    gridTargets.some((t) => t !== grid) ||
    !inSegment(grid) ||
    !inSegment(grid + GRID.endArg)
  ) {
    return "this EBOOT's reward grid doesn't match";
  }
  if (
    !GRID_EXACT.every(([off, w]) => at(grid + off) === w) ||
    at(grid + GRID.fillCall) >>> 26 !== 0x03 ||
    at(grid + GRID.iconsCall) >>> 26 !== 0x03 ||
    at(grid + GRID.endCall) >>> 26 !== 0x03 ||
    jumpTarget(at(grid + GRID.endCall), grid + GRID.endCall) !==
      jumpTarget(at(grid + GRID.iconsCall), grid + GRID.iconsCall)
  ) {
    return "this EBOOT's reward grid layout doesn't match";
  }
  return { grid, calls };
}

export const rewardColorsObjects = () => decodeObjects(REWARD_COLORS_OBJECTS);

export const rewardColorsReport = (): Report => ({
  title: "Reward screen categories",
  notes: [
    "Quest reward cells are tinted by source (blue Quest, gold Bonus, green Capture, orange Break, crimson Pact, purple Elite), with a matching source label above the reward box for the hovered item.",
    "A pig snout stamped on a reward's corner marks one Poogie's luck made rarer, and a purple gem one an elite monster added.",
  ],
  lines: [],
  summary: "Reward screen categories: on",
});

/** Reward screen categories: baked into every disc whose EBOOT matches. */
export function prepareRewardScreen(plan: LoaderPlan) {
  const { game } = plan.context;
  if (typeof plan.sites === "string") return;
  const found = prepareRewardColors(game.eboot!, plan.sites, game.gameTask.ovl);
  if (typeof found === "string") {
    plan.reports.push(notApplied("Reward screen categories", found));
    return;
  }
  plan.objects.push(...rewardColorsObjects());
  Object.assign(plan.externs, found.externs);
  plan.rewardColors = found;
}
