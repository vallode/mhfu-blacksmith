/**
 * The Bestiary's Vitals perks (`guild.perks`): a monster's health gauge under
 * the hunter's name plate (`blob/perks-vitals.c`). Every "<Monster> Vitals"
 * covers the monster, its subspecies and its rare species through the same
 * hunt counter rows as Sighting, Tracks and Nerve.
 *
 * The gauge is drawn on RF_HOOK_HUD, after the game's own gauges, so the
 * track has no hook 8 calls at all. It reuses what `hud.monsterHp` already
 * finds (`monster-hp.ts`). Under this track's own externs: game_task's
 * monster manager and species table, the HUD's frame, fill and
 * stretched-sprite routines, and the HUD's sprite table. Under their shared
 * names (`blob/captured.h`): the quest object and its spawn-record lookup,
 * which tell a captured monster. A disc without the capture lookup leaves the
 * track out rather than keep a captured monster's gauge: Vitals promises it
 * goes once the monster is captured.
 */
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import type { HookCall } from "./game-hooks.js";
import type { Segment } from "./mips.js";
import { findMonsterHpExterns } from "./monster-hp.js";

/** The blob's externs for the track, as all off: its flag 0 and its addresses 0. */
export const VITALS_OFF: Record<string, number> = {
  rf_perks_vitals: 0,
  rf_perks_vitals_game_task: 0,
  rf_perks_vitals_monsters: 0,
  rf_perks_vitals_em_chunks: 0,
  rf_perks_vitals_hud_frame: 0,
  rf_perks_vitals_hud_fill: 0,
  rf_perks_vitals_hud_sprite: 0,
  rf_perks_vitals_hud_sprites: 0,
};

export interface Vitals {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The blob's calls and externs for the track, or why they can't be found. */
export function prepareVitals(
  vanillaEboot: Buffer,
  segment: Segment,
  gauges: number,
  gameTask: Buffer,
  ovl: OvlFile,
): Vitals | string {
  // hud.monsterHp finds all of it; only its mode is ignored (Vitals shows always).
  const found = findMonsterHpExterns(vanillaEboot, segment, gauges, gameTask, ovl, "always");
  if (typeof found === "string") return found;
  const gameTaskBase = found.rf_game_task;
  const monsters = found.rf_monsters;
  const chunks = found.rf_em_chunks;
  const frame = found.rf_hud_frame;
  const fill = found.rf_hud_fill;
  const sprite = found.rf_hud_sprite;
  const sprites = found.rf_hud_sprites;
  const quest = found.rf_quest;
  const record = found.rf_spawn_record;
  if (
    gameTaskBase === undefined ||
    monsters === undefined ||
    chunks === undefined ||
    frame === undefined ||
    fill === undefined ||
    sprite === undefined ||
    sprites === undefined
  ) {
    return "this EBOOT's monster HUD code doesn't match";
  }
  if (quest === undefined || record === undefined) {
    return "this EBOOT's monster capture code doesn't match";
  }
  return {
    calls: [],
    externs: {
      rf_perks_vitals: 1,
      rf_perks_vitals_game_task: gameTaskBase,
      rf_perks_vitals_monsters: monsters,
      rf_perks_vitals_em_chunks: chunks,
      rf_perks_vitals_hud_frame: frame,
      rf_perks_vitals_hud_fill: fill,
      rf_perks_vitals_hud_sprite: sprite,
      rf_perks_vitals_hud_sprites: sprites,
      rf_quest: quest,
      rf_spawn_record: record,
      ...(found.rf_party_save === undefined
        ? {}
        : {
            rf_party_save: found.rf_party_save,
            rf_party_players: found.rf_party_players!,
            rf_party_unit: found.rf_party_unit!,
          }),
    },
  };
}
