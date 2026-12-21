/**
 * Damage numbers (`hud.damageNumbers`): blob code (`blob/damage.c`) on the
 * code loader's hit, quest frame and HUD hooks (`game-hooks.ts`) pops a
 * number at the part each of the hunter's hits struck. This finds the
 * game's addresses the blob reads and calls, per disc.
 *
 * What the game does (found on the EU and JP discs, in PPSSPP's debugger):
 *
 * - The hit function (see `game-hooks.ts`) works the damage out as raw
 *   (the attack's power × its motion value × hitzone × sharpness × the
 *   hunter's attack multiplier) plus the element's share (the attack's
 *   element value × the part's element hitzone × elemental sharpness). The
 *   attack's `+0x28` flags say which element: 0x10 fire, 0x20 water, 0x40
 *   thunder, 0x80 ice, 0x100 dragon. For a melee hit it writes the hit's
 *   quality, hitzone × sharpness, to the attack's `+0x74` (and the hunter's
 *   `+0x397`): 3 at 1.0 or more, 2 at 0.45, 1 (a bounce) at 0.25 or under,
 *   else 0; shots leave it 0 and use the part's shot
 *   hitzone (the hitzone row's fourth byte). Affinity's roll is in the
 *   attack's `+0x2B`: 0x80 a critical, 0x40 a negative one.
 * - A monster's update takes the frame's part damage (`+0x3B8`, an s16 per
 *   part) off its HP times its defense multiplier (`+0x384`, a float).
 * - `jointPos(entity, out, joint)` (EU 0x08865F24) gives a joint's world
 *   position; a hitbox's first halfword is its joint.
 * - `project(camera, out, in)` (EU 0x08814674) puts a world position on the
 *   screen: x and y in pixels, then depth and w, with VFPU loads and stores
 *   that need both vectors 16-aligned. The game's name tags project the
 *   point above a hunter with the camera behind a global (EU `*0x089CBBE4`)
 *   and print at that x and y.
 * - The printer (see `pact.ts`) draws its glyphs at the size in its `+0x12C`
 *   (width) and `+0x12D` (height), with `+0x15F` its line height, as a
 *   setter (EU 0x08890DE8) shows. The numbers set them per number and put
 *   them back.
 * - The hit function's next call, which hook 7 takes, is the status buildup
 *   `(monster, attack)` (EU 0x09C44F08, see `element-motion.ts`; with
 *   `weapons.elementMotion` it also reads the attacker from the hit
 *   function's `$s4`, which the blob sets for its own call): for each
 *   status flag in the attack's `+0x28` (1 sleep, 2 poison, 4 paralysis,
 *   8 tranquilizer) it adds the attack's value to the monster's s16
 *   counter for it (`+0x38C` sleep, `+0x38E` tranquilizer, `+0x390`
 *   poison, `+0x392` paralysis). The blob runs it on those counters to see
 *   what the hit builds, then puts them back. KO isn't a flag: right after
 *   that call the hit function adds the attack's `+0x30` times the hitzone
 *   row's KO byte (`+9`) over 100 (floats, cut to an s16), a tenth more when
 *   the kitchen skill check (below) gives whoever hit Felyne Knock-Out (48),
 *   to `+0x394`, unless the
 *   attack's `+0x0F` is set; the blob works it out the same way. The
 *   monster's update (game_task, EU 0x09AC84A8) takes each counter into its
 *   meter against a threshold the monster's record gave it (EU 0x09ACC03C):
 *   sleep `+0x444` (meter `+0x446`), tranquilizer `+0x44A` (`+0x44C`), poison
 *   `+0x450` (`+0x388`), paralysis `+0x456` (`+0x458`), KO `+0x566`
 *   (`+0x440`), each below 1 where it's immune, and sets a bit of `+0x522`
 *   when it's met (1, 2, 4, 8, 0x10 in that order: tranquilizer, sleep,
 *   poison, paralysis, KO). It skips them all while the monster's `+0x4C0`
 *   (s8 frames; 30 as it falls asleep) is above 0, and sleep, paralysis and
 *   KO while their bit is set; poison while poisoned is held under its
 *   threshold. The blob shows none of what's thrown away.
 *
 * - Felyne Constructor (kitchen skill 43): right after adding the element's
 *   share, the hit function (EU 0x09C44A64) multiplies raw and element by
 *   ten when its `$s6` low byte is 1, the hunter has the skill (the kitchen
 *   skill check, EBOOT EU 0x088D6A54, `(hunter, skill)`), and the monster is
 *   breakable rocks (class `+0x1E9` 1, type `+0x1E8` 0x1D). The hook passes
 *   `$s6`; the blob calls the check the game calls there. Where the check
 *   isn't found, or the hit code writes `$s6` before the hook, the blob
 *   leaves the element's share as it is; the numbers still show.
 *
 * - A Felyne Comrade's hits come through the same function with the Comrade's
 *   unit as the hunter (kind `+0x1E9` 0, type `+0x1E8` 12, as Cat Overboard
 *   tells them apart); `hud.comradeNumbers` shows them.
 *
 * Everything is found by code signatures, which match the EU and JP (FUC)
 * discs.
 */
import type { OvlFile } from "mhfu-extract/src/container/ovl.js";
import { DAMAGE_OBJECTS } from "../blob/damage-object.js";
import { decodeObjects } from "../blob/link.js";
import type { LoaderFeature } from "../mods.js";
import { ELEMENT_ADD_SIGNATURE, findHitSite, type HookSites } from "./game-hooks.js";
import { findUnique, hiLo, jumpTarget, word } from "./mips.js";
import { findMonsterExterns } from "./monster-hp.js";
import { findTextExterns } from "./hud-text.js";

export const DAMAGE_NUMBERS = ["off", "total", "split"] as const;
export type DamageNumbers = (typeof DAMAGE_NUMBERS)[number];
/** The blob's `rf_damage_mode` (`blob/damage.c`): its mode + 1, as an extern's address is never 0. */
export const MODE = { off: 1, total: 2, split: 3 } as const;

/** `project(camera, out, in)` (EU 0x08814674, JP 0x08815434), masked. */
export const PROJECT_SIGNATURE = [
  0x27bdffe0, 0x3c030000, 0x8c670000, 0xc4e00000, 0x27a3001c, 0xe7a0001c, 0xd8c00000, 0xc8610000,
  0x65018080, 0xf8a00000, 0x3c030000, 0xaca30000, 0x44831000, 0x24830bc0,
];
/** `jointPos(entity, out, joint)` (EU 0x08865F24, JP 0x08865F1C), masked. */
export const JOINT_POS_SIGNATURE = [
  0x27bdfff0, 0xafbf0000, 0xafb00000, 0x00a08021, 0x7c062e20, 0x0c000000, 0x24840080, 0xc4400100,
  0xe6000000, 0xc4400104, 0xe6000004, 0xc4400108, 0xe6000008, 0x8fbf0000, 0x8fb00000, 0x03e00008,
];

/** `addiu $a1, $zero, 43`: Felyne Constructor, the kitchen skill check's argument. */
const CONSTRUCTOR_ARGUMENT = 0x2405002b;
/** How far past the element's add the check's `jal` is looked for (EU 0x34 bytes). */
const CONSTRUCTOR_REACH = 0x80;
/** `$s6`, the flag the hit function tests before the check. */
const S6 = 22;

/** Whether an instruction can write `reg`: conservative, any field naming it as a destination. */
function writes(w: number, reg: number): boolean {
  const op = w >>> 26;
  const rt = (w >>> 16) & 31;
  const rd = (w >>> 11) & 31;
  if (op === 0x00 || op === 0x1c) return rd === reg; // SPECIAL, SPECIAL2
  if (op === 0x1f) return rd === reg || rt === reg; // SPECIAL3: ext/ins write rt, seb/seh rd
  if ((op >= 0x08 && op <= 0x0f) || (op >= 0x20 && op <= 0x26)) return rt === reg; // ALU immediates, loads
  if (op === 0x11) return ((w >>> 21) & 31) === 0 && rt === reg; // mfc1
  return false;
}

/**
 * The kitchen skill check the hit function calls for Felyne Constructor
 * (EU 0x09C44A80: `jal` with `addiu $a1, $zero, 43` in its delay slot,
 * shortly after the element's add), or why it can't be used. Hook 7 reads
 * `$s6` at the hit call (`hitCall`, a file offset), so nothing from the
 * element's add to there may write it (EU writes it nowhere).
 */
export function findKitchenSkill(
  gameSub: Buffer,
  gameSubBase: number,
  hitCall: number,
): number | string {
  const segment = { offset: 0, vaddr: gameSubBase, size: gameSub.length & ~3 };
  const [element] = findUnique(gameSub, segment, [ELEMENT_ADD_SIGNATURE]);
  if (element == null) return "this game's monster hit code doesn't match";
  const from = element - gameSubBase;
  if (hitCall <= from) return "this game's monster hit code doesn't match";
  const found: number[] = [];
  for (let at = from; at < from + CONSTRUCTOR_REACH && at + 8 <= hitCall; at += 4) {
    const w = word(gameSub, at);
    if (w >>> 26 === 0x03 && word(gameSub, at + 4) === CONSTRUCTOR_ARGUMENT) {
      found.push(jumpTarget(w, gameSubBase + at));
    }
  }
  if (found.length !== 1) return "this game's Felyne Constructor check wasn't found";
  for (let at = from; at < hitCall; at += 4) {
    if (writes(word(gameSub, at), S6)) return "this game's hit code reuses $s6 before the hook";
  }
  return found[0]!;
}

/** The blob's `rf_kitchen_skill` when the check can't be used: no Felyne Constructor scaling. */
export const NO_KITCHEN_SKILL = 1;

/** The camera's global: what `lui r, hi; lw $a0, lo(r)` loads just before the `jal project`s. */
function findCamera(vanillaEboot: Buffer, sites: HookSites, project: number): number | null {
  const { segment } = sites;
  const holders = new Map<number, number>();
  for (let at = segment.offset + 8; at + 4 <= segment.offset + segment.size; at += 4) {
    const w = word(vanillaEboot, at);
    if (w >>> 26 !== 0x03 || jumpTarget(w, segment.vaddr + (at - segment.offset)) !== project) {
      continue;
    }
    const lw = word(vanillaEboot, at - 4);
    const lui = word(vanillaEboot, at - 8);
    const base = (lw >>> 21) & 31;
    if (lw >>> 26 !== 0x23 || ((lw >>> 16) & 31) !== 4) continue;
    if (lui >>> 26 !== 0x0f || ((lui >>> 16) & 31) !== base) continue;
    const holder = hiLo(lui, lw);
    holders.set(holder, (holders.get(holder) ?? 0) + 1);
  }
  return holders.size === 1 ? [...holders.keys()][0]! : null;
}

/** The blob's externs for damage numbers, or why they can't be found. */
export function findDamageExterns(
  vanillaEboot: Buffer,
  sites: HookSites,
  gameTask: Buffer,
  ovl: OvlFile,
  mode: DamageNumbers,
  statusBuildup: number,
  status: boolean,
  comrade: boolean,
  kitchenSkill: number,
): Record<string, number> | string {
  const [project, jointPos] = findUnique(vanillaEboot, sites.segment, [
    PROJECT_SIGNATURE,
    JOINT_POS_SIGNATURE,
  ]);
  if (project == null) return "this EBOOT's projection code doesn't match";
  if (jointPos == null) return "this EBOOT's joint code doesn't match";
  const camera = findCamera(vanillaEboot, sites, project);
  if (camera == null) return "this EBOOT's camera wasn't found";
  const text = findTextExterns(vanillaEboot, sites);
  if (typeof text === "string") return text;
  const monsters = findMonsterExterns(gameTask, ovl);
  if (typeof monsters === "string") return monsters;
  return {
    rf_game_task: monsters.rf_game_task!,
    rf_printer: text.rf_printer!,
    rf_print: text.rf_print!,
    rf_camera: camera,
    rf_project: project,
    rf_joint_pos: jointPos,
    rf_damage_mode: MODE[mode],
    rf_status_buildup: statusBuildup,
    rf_damage_status: status ? 2 : 1,
    rf_damage_comrade: comrade ? 2 : 1,
    rf_kitchen_skill: kitchenSkill,
  };
}

export const damageObjects = () => decodeObjects(DAMAGE_OBJECTS);

export const damageNumbers: LoaderFeature = {
  title: "Damage numbers",
  on: (settings) => settings["hud.damageNumbers"] !== "off",
  inGame: true,
  prepare: ({ game, settings, sites }) => {
    if (typeof sites === "string") return sites;
    const sub = game.gameSub.ovl;
    const hit = findHitSite(sub.reader.buf, sub.loadBase);
    if (typeof hit === "string") return hit;
    // Only Felyne Constructor on rocks needs it: without it, the rest still shows.
    const constructor = findKitchenSkill(sub.reader.buf, sub.loadBase, hit.call);
    const kitchenSkill = typeof constructor === "string" ? NO_KITCHEN_SKILL : constructor;
    const { ovl } = game.gameTask;
    const externs = findDamageExterns(
      game.eboot!,
      sites,
      ovl.reader.buf,
      ovl,
      settings["hud.damageNumbers"],
      hit.target,
      settings["hud.statusNumbers"],
      settings["hud.comradeNumbers"],
      kitchenSkill,
    );
    return typeof externs === "string" ? externs : { objects: damageObjects(), externs, hit };
  },
};
