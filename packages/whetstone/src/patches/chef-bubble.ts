/**
 * Chef present bubbles (`house.chefBubbles`): a Felyne Kitchen chef with a
 * present for the hunter gets the speech bubble people in town have. The blob
 * code is `blob/chef-bubble.c`, on a call of hook 8; this finds it per disc.
 *
 * What the game does (`lobby_task.ovl`, EU addresses; US, JP and FUC have the
 * same code elsewhere):
 *
 * - Each frame an NPC without a bubble (`+0x484`) is asked for one: their
 *   person's check (`+0x480`; 28 is a chef) runs with its third argument 1,
 *   and calls `mark(town, npc, 1)` (EU 0x09A9ED58) to set it. The chef's
 *   check (EU 0x09A9DEC8) only does so for the first chef's presents for
 *   meals cooked.
 * - The same check with 0 is the talk. For chef `+0x1E6` it reads the talk
 *   flags at the chef's save record `+0x0E`, and when only bit 0 (they've met)
 *   is set, rolls `rand() & 7`: small talk (bit 1) 5 in 8, a present (bit 2) 2,
 *   a request for items (bit 3) 1. A present handed over sets bit 1; one the
 *   pouch had no room for waits. Bit 5 is the thanks' present for the items.
 *   A quest clears all but bit 0.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderFeature } from "../mods.js";
import type { Report } from "../report.js";
import { decodeObjects } from "../blob/link.js";
import { CHEF_BUBBLE_OBJECTS } from "../blob/chef-bubble-object.js";
import type { HookCall } from "./game-hooks.js";
import { jalTo, jumpTarget, op } from "./mips.js";

/**
 * The chef's check: `addiu $sp, -0x20; sw $ra; sw $s3; sw $s2; sw $s1;
 * sw $s0; move $s3, $a0; beqz $a2, talk; move $s2, $a1; lhu $v1, 0x1e6($s2)`.
 */
const CHECK_WORDS = [
  0x27bdffe0,
  0xafbf001c,
  0xafb30018,
  0xafb20014,
  0xafb10010,
  0xafb0000c,
  0x00809821,
  null,
  0x00a09021,
  0x964301e6,
] as const;
/** `ori $at, $at, 0x96f4`: the chefs' counts in the save, ahead of their records. */
const CHEF_COUNTS = 0x342196f4;
/** `andi $v1, $v0, 7; slti $v0, $v1, 5`: the talk's roll. */
const ROLL_WORDS = [0x30430007, 0x28620005] as const;

export function prepareChefBubbles(
  lobbyTask: LoadedOverlay,
): { externs: Record<string, number>; calls: HookCall[] } | string {
  const { reader, loadBase: base } = lobbyTask.ovl;
  const code = reader.buf;
  const end = base + code.length;
  const at = (vaddr: number) =>
    vaddr >= base && vaddr + 4 <= end ? code.readUInt32LE(vaddr - base) : 0;
  const mismatch = "this game's Felyne chefs don't match";
  const checks: number[] = [];
  for (let pc = base; pc + CHECK_WORDS.length * 4 <= end; pc += 4) {
    if (CHECK_WORDS.every((w, k) => w == null || at(pc + k * 4) === w)) checks.push(pc);
  }
  if (checks.length !== 1) return mismatch;
  const check = checks[0]!;
  const calls: number[] = [];
  for (let pc = base; pc < end; pc += 4) if (at(pc) === jalTo(check)) calls.push(pc);
  if (calls.length !== 1) return mismatch;

  /** The address a `lui` and the `lw` after it read, from the `lui`. */
  const global = (lui: number, lw: number) => ((at(lui) << 16) + ((at(lw) << 16) >> 16)) >>> 0;
  let save = 0;
  let mark = 0;
  let roll: { rand: number; random: number } | null = null;
  for (let pc = check; pc < check + 0x400; pc += 4) {
    // `lui; lw $v1; lui $at, 6; ori $at, $at, 0x96f4; …; jal mark`.
    if (!save && at(pc + 12) === CHEF_COUNTS) save = global(pc, pc + 4);
    if (save && !mark && op(at(pc)) === 3) mark = jumpTarget(at(pc), pc);
    // `lui $v0; jal rand; lw $a0, lo($v0); andi $v0, $v0, 0xffff; andi; slti`.
    if (ROLL_WORDS.every((w, k) => at(pc + k * 4) === w) && op(at(pc - 12)) === 3) {
      roll = { rand: jumpTarget(at(pc - 12), pc - 12), random: global(pc - 16, pc - 8) };
    }
  }
  if (!save || !mark || !roll) return mismatch;
  return {
    externs: {
      rf_chef_check: check,
      rf_chef_mark: mark,
      rf_chef_rand: roll.rand,
      rf_chef_random: roll.random,
      rf_chef_save: save,
    },
    calls: [{ call: calls[0]!, target: check, overlay: lobbyTask }],
  };
}

export const chefBubbleObjects = () => decodeObjects(CHEF_BUBBLE_OBJECTS);

export const chefBubbleReport = (): Report => ({
  title: "Chef present bubbles",
  notes: ["A Felyne Kitchen chef with a present for you has a speech bubble over them."],
  lines: [],
  summary: "Chef present bubbles: a chef with a present for you shows it",
});

export const chefBubbles: LoaderFeature = {
  title: "Chef present bubbles",
  on: (settings) => settings["house.chefBubbles"],
  prepare: ({ game }) => {
    const found = prepareChefBubbles(game.lobbyTask);
    if (typeof found === "string") return found;
    return { ...found, objects: chefBubbleObjects(), report: chefBubbleReport() };
  },
};
