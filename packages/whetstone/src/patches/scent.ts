/**
 * Khezu hunts by scent (`monsterAi.scent`): Khezu and Red Khezu notice a
 * hunter in range from any side, Smoke Bombs do nothing to them, and a Dung
 * Bomb's cloud takes their nose away. Blob code (`blob/scent.c`) on one call
 * in each monster's update.
 *
 * What the game does (EU `game_task`; read and run in a MIPS sandbox):
 *
 * - A monster's update works out what it senses, in this order: the hunters
 *   near it (0x09ACCAF8, vtable `+0x90`: the distance along the ground to
 *   each at `+0x668`, suspicion at `+0x688`, and those close enough engaged
 *   at once), then the ones it sees (0x09AC9BB8, a bit each at `+0x513`).
 *   Then 0x09AC9B08, called once, makes the seen engaged (`+0x503`, the time
 *   it keeps after them at `+0x514`) and gives back who it's after, which is
 *   what makes an unaware monster notice. Its AI runs after that.
 * - Sight is a cone in front, from the record at `+0x644`: range, then how
 *   far down and up, and half its angle (u16 at `+0x10`). Khezu's is
 *   Rathian's: 5000 units and 30°. A wall, or a cloud of a Smoke Bomb in
 *   between (0x09AD40E8), hides a hunter from every monster. While a monster
 *   lies down, `+0x644` is the species' second record, with a 10° half angle.
 * - Both bombs leave a cloud in a list of the monster manager's (`+0x108`, 32
 *   places): its place, radius (`+0x10`; a Dung Bomb's is 3000), kind
 *   (`+0x16`, bit 1 for dung), area (`+0x18`) and the 690 frames it lasts.
 *   Only the Rathians, Rathaloses, Kut-Kus and Gypceroses smell dung, while
 *   unaware (0x09AC648C): they run the script at their AI root's `+0x38`,
 *   which leaves the area. Khezu's root has none there.
 * - Khezu's AI, aware but with nobody to go for, goes to state 5 of its
 *   root's first table: three times it turns some way or looks about (actions
 *   1.3 and 0.13; 2.16 on the ceiling), going back to the fight if it's
 *   engaged after one, and then it takes off and leaves the area.
 *
 * The call to 0x09AC9B08 goes through the blob (`calls` in `game-hooks.ts`),
 * so what it senses is settled just before the AI reads it, whatever else
 * writes it (the Provoker perk, say).
 */
import { OVL_HEADER_SIZE, type OvlFile } from "mhfu-extract/src/container/ovl.js";
import { decodeObjects } from "../blob/link.js";
import { SCENT_OBJECTS } from "../blob/scent-object.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import { notApplied, type Report } from "../report.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, hiLo, jalsTo, jumpTarget, maskWord } from "./mips.js";
import { findMonsterExterns } from "./monster-hp.js";

/**
 * 0x09AC9B08 from its fifth word, masked: the seen bits, the engaged bits,
 * `emChunk` `+0x146` and the timers, which are the fields the blob writes.
 */
export const MERGE_SIGNATURE = [
  0x24020000, 0x90860513, 0x00a23804, 0x00c73024, 0x50c0000f, 0x90860503, 0x90860503, 0x30e700ff,
  0x00c73025, 0xa0860503, 0x908701e8, 0x000730c0, 0x00c73023, 0x00063080, 0x00c73021, 0x00063100,
  0x01063021, 0x84c60146, 0x1000000f, 0xa4660514, 0x00c73024, 0x50c0000d, 0x24a50001,
];
/** Its first two words: `move a1,zero; move v1,a0`. */
export const MERGE_START = [0x00002821, 0x00801821];
/**
 * In 0x09AD2960, masked: `lui v0,hi; lw a0,lo(v0); jal hunter; move a1,s1`,
 * then the hits by that hunter (`+0x482`) against the last seen (`+0x48A`).
 */
export const HITS_SIGNATURE = [
  0x3c020000, 0x8c440000, 0x0c000000, 0x02202821, 0x50400010, 0x26310001, 0x86040482, 0x8603048a,
  0x1064000b, 0x00000000,
];
/**
 * In the dung check (EU 0x09AD24A0, JP 0x09ACD768), masked: `lw t3,0x108(v0)`,
 * then a cloud's area and kind. JP and FUC were compiled with the cloud in `t2`.
 */
export const CLOUDS_SIGNATURE = [
  0x8c4b0000, 0x51600028, 0x258c0001, 0x95690018, 0x9482029a, 0x15220023, 0x00000000, 0x91620016,
  0x30420002, 0x1040001f, 0x00000000, 0x90820280,
];
export const CLOUDS_SIGNATURE_JP = [
  0x8c4a0000, 0x51400028, 0x258c0001, 0x95490018, 0x9482029a, 0x15220023, 0x00000000, 0x91420016,
  0x30420002, 0x1040001f, 0x00000000, 0x90820280,
];
/** `maskWord`, with the JP form's words read as the other's: one search for both forms. */
function eitherRegister(w: number): number {
  const m = maskWord(w);
  const k = CLOUDS_SIGNATURE_JP.indexOf(m);
  return k < 0 ? m : CLOUDS_SIGNATURE[k]!;
}
const CLOUD_LIST = 0x108;

export interface ScentSites {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The call scent goes ahead of and the blob's externs, or why they can't be found. */
export function findScentSites(gameTask: LoadedOverlay): ScentSites | string {
  const ovl: OvlFile = gameTask.ovl;
  const task = ovl.reader.buf;
  const word = (vaddr: number) => task.readUInt32LE(vaddr - ovl.loadBase);
  const code = {
    offset: OVL_HEADER_SIZE,
    vaddr: ovl.loadBase + OVL_HEADER_SIZE,
    size: (task.length - OVL_HEADER_SIZE) & ~3,
  };
  const [body, hits] = findUnique(task, code, [MERGE_SIGNATURE, HITS_SIGNATURE]);
  const [clouds] = findUnique(task, code, [CLOUDS_SIGNATURE], eitherRegister);
  const merge = (body ?? 0) - 16;
  if (body == null || hits == null || MERGE_START.some((w, k) => word(merge + k * 4) !== w)) {
    return "game_task's monster senses don't match";
  }
  // `lw` offsets are masked in the signature.
  if (clouds == null || (word(clouds) & 0xffff) !== CLOUD_LIST) {
    return "game_task's Dung Bomb code doesn't match";
  }
  const calls: HookCall[] = jalsTo(task, code, merge).map((call) => ({
    call,
    target: merge,
    overlay: gameTask,
  }));
  if (calls.length !== 1) return "game_task's monster update doesn't match";
  const monsters = findMonsterExterns(task, ovl);
  if (typeof monsters === "string") return monsters;
  return {
    calls,
    externs: {
      rf_game_task: monsters.rf_game_task!,
      rf_monsters: monsters.rf_monsters!,
      rf_em_chunks: monsters.rf_em_chunks!,
      rf_scent_merge: merge,
      rf_scent_hunters: hiLo(word(hits), word(hits + 4)),
      rf_scent_hunter: jumpTarget(word(hits + 8), hits + 8),
    },
  };
}

export const scentObjects = () => decodeObjects(SCENT_OBJECTS);

export function scentReport(): Report {
  return {
    title: "Khezu hunts by scent",
    summary: "Khezu hunts by scent: Dung Bombs take its nose away",
    notes: [
      "Khezu and Red Khezu notice a hunter in range from any side, and Smoke Bombs don't hide one from them.",
      "A Dung Bomb that bursts near one makes it lose the hunter: once its move is done, it searches for 10 seconds, then 5, then 2.5 each time after, or until the hunter hits it.",
    ],
    lines: [],
  };
}

/**
 * Khezu's scent (`monsterAi.scent`) on the call in the monsters' update,
 * which it shares with Dung Bombs (`dungBombs`).
 */
export const khezuScent: LoaderFeature = {
  title: "Khezu hunts by scent",
  on: (settings) => settings["monsterAi.scent"],
  prepare({ game, sites }) {
    const found = typeof sites === "string" ? sites : findScentSites(game.gameTask);
    if (typeof found === "string") return found;
    return {
      objects: scentObjects(),
      externs: found.externs,
      calls: found.calls,
      finish: (applied) =>
        applied ? scentReport() : notApplied(khezuScent.title, "the code loader didn't go in"),
    };
  },
};
