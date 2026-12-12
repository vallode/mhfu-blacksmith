/**
 * Small monsters near a large one behave as in the game: what Monster
 * aggression (`monsterAi.aggression`) and Liver of Legend!'s Cephalos
 * (`quests.liverOfLegend`) added to them is undone while a living large
 * monster is in their area. Blob code (`blob/calm-smalls.c`).
 *
 * What the game does (EU `game_task`):
 *
 * - The AI's interpreter hands op `80` to one function, from one call (EU
 *   0x09AB89E0): `(monster, the byte after the 80)`. On `00 N` it rolls the
 *   monster's `+0x322 & 0x1F`, adds up the entries' weights from the script,
 *   and gives back where the AI goes on.
 * - The small monsters Aggression changes (`monster-attacks.ts`) run a large
 *   monster's script: Cephalos (Cephadrome's), Vespoids and Hornetaurs
 *   (Vespoid Queen's), Blangos, Congas and Shakalakas. The same bytes serve
 *   both, so the old weights go in for one small monster's pick at a time.
 */
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";
import { MONSTER_CHUNK_SIZE } from "mhfu-extract/src/monsters/hitzones.js";
import { CALM_SMALLS_OBJECTS } from "../blob/calm-smalls-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderPlan } from "../loader-plan.js";
import type { WhetstoneSettings } from "../settings.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, jalsTo } from "./mips.js";
import {
  REACH_FACTOR,
  findChoices,
  leanTowardsReach,
  matchesAttackData,
  type Choice,
  type ScriptChoices,
} from "./monster-ai.js";
import type { AttackData } from "./monster-attacks.js";
import { MONSTER_REACH } from "./monster-reach.js";
import { findMonsterExterns } from "./monster-hp.js";

/**
 * The weighted choice's roll (EU 0x09AB8AB8), as `findUnique` masks it: `lhu v0,0x322(s4); move s2,zero;
 * addiu a1,a1,2; andi v0,v0,0x1f; blez s1; move s3,zero; andi s0,v0,0xffff;
 * move a0,s4; li a2,0x80; jal skip; li a3,0xff; lbu a0,2(v0)`.
 */
export const ROLL_SIGNATURE = [
  0x96820322, 0x00009021, 0x24a50002, 0x3042001f, 0x1a200025, 0x00009821, 0x3050ffff, 0x02802021,
  0x24060000, 0x0c000000, 0x24070000, 0x90440002,
];
/** How far the roll is into the function. */
export const ROLL_AT = 0xd8;
/** Its first words: `addiu sp,sp,-0x20; sw ra,0x1c(sp)`. */
export const CHOOSE_START = [0x27bdffe0, 0xafbf001c];

export interface CalmSites {
  /** The call the old weights go around. */
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The monster externs the blob needs, with the choice's call, or why not. */
export function findCalmSites(gameTask: LoadedOverlay): CalmSites | string {
  const { ovl } = gameTask;
  const task = ovl.reader.buf;
  const code = {
    offset: OVL_HEADER_SIZE,
    vaddr: ovl.loadBase + OVL_HEADER_SIZE,
    size: (task.length - OVL_HEADER_SIZE) & ~3,
  };
  const [roll] = findUnique(task, code, [ROLL_SIGNATURE]);
  const choose = (roll ?? 0) - ROLL_AT;
  const word = (vaddr: number) => task.readUInt32LE(vaddr - ovl.loadBase);
  if (roll == null || CHOOSE_START.some((w, k) => word(choose + k * 4) !== w)) {
    return "game_task's monster AI choices don't match";
  }
  const calls = jalsTo(task, code, choose).map((call) => ({
    call,
    target: choose,
    overlay: gameTask,
  }));
  if (calls.length !== 1) return "game_task's monster AI doesn't match";
  const monsters = findMonsterExterns(task, ovl);
  if (typeof monsters === "string") return monsters;
  return { calls, externs: { ...monsters, rf_calm_choose: choose } };
}

/**
 * `calm` (`game_task` before Aggression) with Monster reach's lean, which
 * stays near a large monster: leans it in place, where `reach` is on and the
 * disc's choices are the ones its data was made from.
 */
export function keepReachInCalm(
  files: readonly ScriptChoices[],
  gameTask: LoadedOverlay,
  calm: Buffer,
  reach: WhetstoneSettings["monsterAi.reach"],
  data: Readonly<Record<string, AttackData>> = MONSTER_REACH,
): void {
  const scripts = files.find((f) => f.file === gameTask);
  const known = data["game_task.ovl"];
  if (reach === "off" || !scripts || !known || !matchesAttackData(scripts.choices, known)) return;
  leanTowardsReach(scripts.choices, calm, known, REACH_FACTOR[reach]);
}

/**
 * What the blob links with: the choice's call and table only with Aggression's
 * `choices`, the Cephalos's distances only where Liver of Legend! changes them.
 */
export function linkCalmSmalls(found: CalmSites, choices: Buffer | null, cephalos: boolean) {
  const { rf_calm_choose, ...externs } = found.externs;
  const data: Record<string, Buffer> = {};
  if (choices) {
    externs.rf_calm_choose = rf_calm_choose!;
    data.rf_calm_choices = choices;
  }
  if (cephalos) externs.rf_calm_cephalos = 1;
  return { externs, data, calls: choices ? found.calls : [] };
}

/** Liver of Legend!'s report line on its Cephalos near a large monster: `why` null if they go back. */
export const calmCephalosNote = (why: string | null) =>
  why === null
    ? "While a large monster is in the area, they swim off as in the game."
    : `Cephalos still come at you while a large monster is there: ${why}.`;

/** Great Thunderbug's emID: a stat set as large monsters have, but a small monster (`EM_GREAT_THUNDERBUG`, `blob/game.h`). */
const GREAT_THUNDERBUG = 56;

/**
 * The choices a small monster can make whose weights differ between `calm`
 * (`game_task` without Aggression) and `raised` (as the disc will have it), as
 * `blob/calm-smalls.c` reads them, or null if there are none. `tableAt` is the
 * monster table.
 */
export function calmChoiceTable(
  files: readonly ScriptChoices[],
  gameTask: LoadedOverlay,
  tableAt: number,
  calm: Buffer,
  raised: Buffer,
): Buffer | null {
  const scripts = files.find((f) => f.file === gameTask);
  if (!scripts) return null;
  const small = (emId: number) =>
    emId === GREAT_THUNDERBUG || raised.readInt8(tableAt + emId * MONSTER_CHUNK_SIZE + 0x14f) <= 0;
  const choices = new Map<number, Choice>();
  for (const emId of scripts.emIds.filter(small)) {
    for (const c of findChoices(gameTask.ovl, scripts.rootsBy.get(emId) ?? [])) {
      if (c.weightAt.some((at) => calm[at] !== raised[at])) choices.set(c.offset, c);
    }
  }
  if (!choices.size) return null;
  const words: number[] = [];
  for (const c of [...choices.values()].sort((a, b) => a.offset - b.offset)) {
    words.push(c.offset | (c.weightAt.length << 24));
    for (const at of c.weightAt) words.push(at | (calm[at]! << 24));
  }
  words.push(0);
  const out = Buffer.alloc(words.length * 4);
  words.forEach((w, k) => out.writeUInt32LE(w >>> 0, k * 4));
  return out;
}

export const calmSmallsObjects = () => decodeObjects(CALM_SMALLS_OBJECTS);

/** Small monsters near a large one, without what Aggression and Liver of Legend! added. */
export function prepareCalmSmalls(plan: LoaderPlan, calmChoices: Buffer | null, cephalos: boolean) {
  if (!calmChoices && !cephalos) return;
  const found =
    typeof plan.sites === "string" ? plan.sites : findCalmSites(plan.context.game.gameTask);
  if (typeof found === "string") {
    plan.boosts.calmWhy = found;
    return;
  }
  plan.objects.push(...calmSmallsObjects());
  const linked = linkCalmSmalls(found, calmChoices, cephalos);
  Object.assign(plan.externs, linked.externs);
  Object.assign(plan.data, linked.data);
  plan.calmSites = { calls: linked.calls, externs: linked.externs };
}
