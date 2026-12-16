/**
 * The area Charts and the Chart Room (`guild.perks`, `blob/perks-charts.c`).
 * They answer the quest minimap's `has_map(_, hunter)` call, which
 * `preparePerks` already hooks (the call after the Felyne's talk), so they
 * add no call of their own. This finds what they read from the game, by
 * signature on both discs:
 *
 * The map draw reads the quest's map from the stage manager
 * (`lui $2,0x9a5; lw $3,-0xfa0($2)` is EU 0x09A4F060, then `lw $3,0x284($3)`),
 * and the map's first stage (the Base Camp) from game_sub's stage-list table
 * (`lui $2,0x9ce; addiu $2,$2,0x470c` is EU 0x09CE470C: a pointer per map,
 * at +map*8, to its u16 stage IDs). The same code is at EU 0x08843654 and JP
 * (FUC) 0x08843604.
 *
 * The map IDs themselves are game data (data/strings/en.json): Forest and
 * Hills 2/16, Desert 3/17, Swamp 4/18, Volcano 5/19, Jungle 6/20, Snowy
 * Mountains 11/21 (its peak 23) and Great Forest 30/31, day and night.
 */
import type { HookCall, HookSites } from "./game-hooks.js";
import { findUnique, hiLo, maskImmediates, type Segment } from "./mips.js";

/**
 * The map draw's stage-manager and stage-list read (EU 0x08843654), every
 * immediate masked. Its first two words load the stage manager global, its
 * sixth and seventh the stage-list table.
 */
export const STAGE_MAP_SIGNATURE = [
  0x3c020000, 0x8c430000, 0x92b20000, 0x8c630000, 0x3c020000, 0x24420000, 0x000318c0, 0x00431021,
  0x8c420000, 0x94450000,
];

/** The Charts' externs on a disc without their code: the blob has them either way. */
export const CHARTS_OFF: Record<string, number> = {
  rf_perks_charts: 0,
  rf_chart_stage_manager: 0,
  rf_chart_stage_lists: 0,
};

export interface Charts {
  externs: Record<string, number>;
  /** The map's call is `preparePerks`'s, so there are none. */
  calls: HookCall[];
}

/**
 * The stage manager global and game_sub's stage-list table, from the map
 * draw's read, or why this disc's map draw doesn't match. Elites use them too,
 * to keep out of Base Camp.
 */
export function findStageGlobals(
  vanillaEboot: Buffer,
  segment: Segment,
): { manager: number; lists: number } | string {
  const [site] = findUnique(vanillaEboot, segment, [STAGE_MAP_SIGNATURE], maskImmediates);
  if (site == null) return "this game's map code doesn't match";
  const at = segment.offset + (site - segment.vaddr);
  const word = (k: number) => vanillaEboot.readUInt32LE(at + k * 4);
  // `lui`/`lw` loads the global, `lui`/`addiu` gives the table's pointer field.
  return { manager: hiLo(word(0), word(1)), lists: hiLo(word(4), word(5)) };
}

/** The stage manager and stage-list globals, or why this disc's map draw doesn't match. */
export function prepareCharts(vanillaEboot: Buffer, sites: HookSites): Charts | string {
  const stages = findStageGlobals(vanillaEboot, sites.segment);
  if (typeof stages === "string") return stages;
  return {
    externs: {
      rf_chart_stage_manager: stages.manager,
      rf_chart_stage_lists: stages.lists,
      rf_perks_charts: 1,
    },
    calls: [],
  };
}
