/**
 * Guild perks: the starter islet (`blob/perks-starter.c`). Most of its perks
 * act on the quest object each quest frame or ride on other tracks' calls;
 * this finds Pack Mule's: the carry drain's stamina calls.
 *
 * What the game does (EU; found by signature on the other discs): while the
 * hunter carries an egg or ore, `game_task` (EU 0x09A99234) asks the kitchen
 * skill check (EBOOT 0x088D6A54) for Felyne Supercat (27). Without it, it
 * drains with `stamina_use(hunter, -1)` (EU 0x09A6A270); with it, either
 * with Runner (0xA8) the every-other-frame drain (EU 0x09A6A380), or, as a
 * flag allows, `stamina_use`. The blob takes the three calls through hook 8
 * and skips one in five while Pack Mule is owned.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskWord } from "./mips.js";

/** The carry drain, from its Supercat check to its last stamina call (EU 0x09A99234). */
export const CARRY_DRAIN_SIGNATURE = [
  0x0e235a95, 0x2405001b, 0x50400017, 0x02002021, 0x02002021, 0x0e235a87, 0x240500a8, 0x304300ff,
  0x24020001, 0x54620006, 0x3c02089d, 0x02002021, 0x0e69a8e0, 0x2405ffff, 0x1000000e, 0x8602055a,
  0x8c42c438, 0x9442001c, 0x30420001, 0x10400008, 0x00000000, 0x02002021, 0x0e69a89c, 0x2405ffff,
  0x10000003, 0x00000000, 0x0e69a89c, 0x2405ffff,
].map(maskWord);

/** The Supercat check's delay slot (`li $a1, 27`) and Runner's (`li $a1, 0xA8`). */
const SUPERCAT = { at: 0x04, word: 0x2405001b };
const RUNNER = { at: 0x18, word: 0x240500a8 };
/** The three stamina calls; each one's delay slot is `li $a1, -1`. */
const DRAINS = [0x30, 0x58, 0x68];
const MINUS_ONE = 0x2405ffff;

export interface Starter {
  /** Pack Mule's calls: the carry drain's three (`rf_perks_starter_site`). */
  calls: HookCall[];
  externs: Record<string, number>;
}

/** Pack Mule's calls and externs, or why not. */
export function prepareStarter(gameTask: LoadedOverlay): Starter | string {
  const task = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  const at = (vaddr: number) => task.readUInt32LE(vaddr - base);
  const [drain] = findUnique(
    task,
    { offset: 0, vaddr: base, size: task.length },
    [CARRY_DRAIN_SIGNATURE],
    maskWord,
  );
  if (drain == null) return "this game's carry drain doesn't match";
  if (at(drain + SUPERCAT.at) !== SUPERCAT.word || at(drain + RUNNER.at) !== RUNNER.word) {
    return "this game's carry drain doesn't match";
  }
  const calls = DRAINS.map((off) => {
    const vaddr = drain + off;
    return { call: vaddr, target: jumpTarget(at(vaddr), vaddr), overlay: gameTask };
  });
  const [everyOther, use, again] = calls as [HookCall, HookCall, HookCall];
  if (
    DRAINS.some((off) => at(drain + off + 4) !== MINUS_ONE) ||
    use.target !== again.target ||
    everyOther.target === use.target
  ) {
    return "this game's carry drain doesn't match";
  }
  return { calls, externs: { rf_perks_starter: 1 } };
}
