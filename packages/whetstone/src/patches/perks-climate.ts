/**
 * The climate perks (`guild.perks`): Desert, Volcano and Snowy Mountains
 * Native, blob code (`blob/perks-climate.c`) on calls of hook 8. This finds
 * the game's Heat Cancel and Cold Elimination checks and the stage manager
 * per disc.
 *
 * What the game does (EU `game_task`; the other discs match the same
 * signatures):
 *
 * - The stage manager is the global `*0x09A4F060`; its u32 `+0x284` is the
 *   quest's map ID (0 in town, 3/17 Desert day/night, 27 Old Desert, 5/19
 *   Volcano, 29 Old Volcano, 11/21 Snowy Mountains, 23 its peak). Its set-up
 *   stores the manager in that global (`lui v0, hi; sw a0, lo(v0)`), the
 *   same code `photo.ts` finds for the rain.
 * - The area's climate (1 mild heat, 2 strong heat, 3 mild cold, 4 strong
 *   cold) drains health in heat (EU 0x09A6D7F0), stops red health
 *   recovering in heat (EU 0x09A697B0) and runs the stamina timer faster in
 *   cold (EU 0x09A69F50), unless a drink is running or the hunter has
 *   `has_skill(hunter, 0x7B)` (Heat Cancel [Hi]) or `has_skill(hunter, 0x7F)`
 *   (Cold Elimination [Hi]). The sweating and shivering motions ask the same.
 *   The skill is in the call's delay slot.
 * - The HUD tints the health gauge in heat (EBOOT 0x08840C24) and the stamina
 *   gauge in cold (0x08840F30) unless `skill_of_tree(hunter, 0x30)` (Heat
 *   Res, EU 0x088D6AC8: the activation the hunter has of that skill tree)
 *   answers 0x7B, or `skill_of_tree(hunter, 0x31)` (Cold Res) 0x7F.
 *
 * The blob answers the `has_skill` calls 1, and the `skill_of_tree` calls
 * the [Hi] activation, on an owned Native's map.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { AMBIENT_SET_SIGNATURE } from "./photo.js";
import {
  codeSegment,
  findUnique,
  hiLo,
  jalsTo,
  masked,
  maskImmediates,
  type Segment,
  word,
} from "./mips.js";

/** Heat Cancel [Hi] (`skill_activation` 48:15): no heat anywhere. */
export const HEAT_CANCEL_SKILL = 0x7b;
/** Cold Elimination [Hi] (`skill_activation` 49:15): no cold anywhere. */
export const COLD_CANCEL_SKILL = 0x7f;

/** Heat Res and Cold Res, the skill trees `skill_of_tree` is asked about. */
export const HEAT_RES_TREE = 0x30;
export const COLD_RES_TREE = 0x31;

/**
 * `skill_of_tree(hunter, tree)` (EU 0x088D6AC8), immediates masked: the
 * activation in the hunter's six active skills (+0x676) whose tree (+0x634)
 * is `tree`, or 0.
 */
export const SKILL_OF_TREE_SIGNATURE = masked([
  0x30a500ff, 0x00003021, 0x00861821, 0x90620634, 0x54450003, 0x24c60001, 0x10000005, 0x90620676,
  0x28c20006, 0x5440fff9, 0x00861821, 0x00001021, 0x03e00008, 0x00000000,
]);

const addiuA1 = (skill: number) => (0x09 << 26) | (5 << 16) | skill;

/** The global holding the stage manager, or why it can't be found. */
export function findStage(vanillaEboot: Buffer): number | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [set] = findUnique(vanillaEboot, segment, [AMBIENT_SET_SIGNATURE]);
  if (set == null) return "this EBOOT's stage manager doesn't match";
  const at = segment.offset + (set - segment.vaddr);
  // The set-up's `lui v0, hi` then `sw a0, lo(v0)`.
  return hiLo(word(vanillaEboot, at), word(vanillaEboot, at + 4));
}

export interface Climate {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The externs a disc without the Natives needs: the perks stay off. */
export const CLIMATE_OFF: Record<string, number> = {
  rf_perks_climate: 0,
  rf_perks_climate_calls: 0,
  rf_stage: 0,
};

/** The Natives' calls and externs, or why they can't be found; `segment` is the EBOOT's code. */
export function prepareClimate(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  segment: Segment,
  hasSkill: number,
): Climate | string {
  const stage = findStage(vanillaEboot);
  if (typeof stage === "string") return stage;

  const [skillOfTree] = findUnique(
    vanillaEboot,
    segment,
    [SKILL_OF_TREE_SIGNATURE],
    maskImmediates,
  );
  if (skillOfTree == null) return "this game's skill tree check doesn't match";

  const calls: HookCall[] = [];
  const found = new Set<number>();
  // The calls of `target` that ask one of `asks` (the skill or tree in the delay slot).
  const addCalls = (target: number, asks: number[]) => {
    const scan = (buf: Buffer, code: Segment, overlay?: LoadedOverlay) => {
      for (const call of jalsTo(buf, code, target)) {
        const delay = word(buf, code.offset + (call - code.vaddr) + 4);
        const ask = asks.find((a) => delay === addiuA1(a));
        if (ask == null) continue;
        found.add(ask);
        calls.push({ call, target, ...(overlay ? { overlay } : {}) });
      }
    };
    scan(vanillaEboot, segment);
    for (const overlay of [gameTask, gameSub]) {
      const buf = overlay.ovl.reader.buf;
      scan(buf, { offset: 0, vaddr: overlay.ovl.loadBase, size: buf.length }, overlay);
    }
  };
  addCalls(hasSkill, [HEAT_CANCEL_SKILL, COLD_CANCEL_SKILL]);
  addCalls(skillOfTree, [HEAT_RES_TREE, COLD_RES_TREE]);
  if (!found.has(HEAT_CANCEL_SKILL) || !found.has(COLD_CANCEL_SKILL)) {
    return "this game's heat and cold skill checks don't match";
  }
  if (!found.has(HEAT_RES_TREE) || !found.has(COLD_RES_TREE)) {
    return "this game's heat and cold gauges don't match";
  }
  return {
    calls,
    externs: { rf_perks_climate: 1, rf_perks_climate_calls: calls.length, rf_stage: stage },
  };
}
