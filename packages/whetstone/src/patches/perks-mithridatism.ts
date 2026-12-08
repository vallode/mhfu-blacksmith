/**
 * Guild perk Mithridatism (`guild.perks`): immunity to poison in the Swamp
 * (maps 4 day and 18 night). Blob code is `blob/perks-mithridatism.c`; this
 * finds the game's `has_skill(hunter, 0x0B)` (Poison Negated) calls and the
 * stage manager global per disc.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import { jalsTo, type Segment, word } from "./mips.js";
import { prepareClimate } from "./perks-climate.js";

/** Poison Negated (`skill_activation` 11, from Poison +15). */
export const POISON_NEGATED_SKILL = 0x0b;

const ADDIU_A1_POISON = (0x09 << 26) | (5 << 16) | POISON_NEGATED_SKILL;
const ORI_A1_POISON = (0x0d << 26) | (5 << 16) | POISON_NEGATED_SKILL;

export interface Mithridatism {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** Mithridatism's calls and externs, or why they can't be found. */
export function prepareMithridatism(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  sites: HookSites,
  hasSkill: number,
): Mithridatism | string {
  const climate = prepareClimate(vanillaEboot);
  if (typeof climate === "string") return climate;
  const stage = climate.externs.rf_stage ?? 0;
  if (!stage) return "this EBOOT's stage manager doesn't match";

  const calls: HookCall[] = [];
  const addCalls = (buf: Buffer, code: Segment, overlay?: LoadedOverlay) => {
    for (const call of jalsTo(buf, code, hasSkill)) {
      const delay = word(buf, code.offset + (call - code.vaddr) + 4);
      if (delay !== ADDIU_A1_POISON && delay !== ORI_A1_POISON) continue;
      calls.push({ call, target: hasSkill, ...(overlay ? { overlay } : {}) });
    }
  };
  addCalls(vanillaEboot, sites.segment);
  addCalls(
    gameTask.ovl.reader.buf,
    {
      offset: 0,
      vaddr: gameTask.ovl.loadBase,
      size: gameTask.ovl.reader.buf.length,
    },
    gameTask,
  );
  addCalls(
    gameSub.ovl.reader.buf,
    {
      offset: 0,
      vaddr: gameSub.ovl.loadBase,
      size: gameSub.ovl.reader.buf.length,
    },
    gameSub,
  );

  if (calls.length === 0) return "this game's poison skill check doesn't match";

  return {
    calls,
    externs: {
      rf_perks_mithridatism: 1,
      rf_perks_mithridatism_calls: calls.length,
      rf_perks_mithridatism_stage: stage,
    },
  };
}

/** The externs a disc without Mithridatism needs: the perk stays off. */
export const MITHRIDATISM_OFF: Record<string, number> = {
  rf_perks_mithridatism: 0,
  rf_perks_mithridatism_calls: 0,
  rf_perks_mithridatism_stage: 0,
};
