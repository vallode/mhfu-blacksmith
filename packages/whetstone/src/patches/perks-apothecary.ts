/**
 * Guild perks: the Apothecary (`blob/perks-apothecary.c`), which shortens
 * the flex after drinking. This finds its two calls in the flex, its end
 * call, the code after its rate check that the blob rewrites, and the
 * sheathed controls' × branch, whose set_state the blob calls to roll out.
 *
 * What the game does (EU; found by signature on the other discs): the flex
 * is `game_task` EU 0x09AA4A08(hunter, mode). Its phase 0 calls the item
 * effect dispatcher (EU 0x09AAB210) for the local hunter; phase 1 waits for
 * the motion to end, then calls end(hunter, 0, 4, 0) (EU 0x09A677F8), and
 * each frame asks has_skill(hunter, 0xAD) and sets both playback rates to
 * 3.4 or 2.0. The sheathed controls' × branch (EU 0x09A9A474) calls
 * set_state(hunter, 0, 0x1C, 4) with the run held and 75 stamina, else
 * set_state(hunter, 0, 8, 0) (EU 0x09A67778).
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskImmediates, maskWord } from "./mips.js";

/** The flex, from its prologue to its return (EU 0x09AA4A08), as the EU disc has it. */
export const FLEX_WORDS = [
  0x27bdfff0, 0xafbf000c, 0xafb00008, 0x908601d5, 0x24030001, 0x10c30018, 0x00808021, 0x50c00003,
  0x24c20001, 0x10000015, 0x960300bc, 0xa20201d5, 0x00002821, 0x00003021, 0x0e69bd30, 0x00003821,
  0x3c03089d, 0x8c64c438, 0x960501e6, 0x90840028, 0x24030001, 0x00a42026, 0x2c840001, 0x54830021,
  0xae0003f4, 0x0e6aac84, 0x02002021, 0xae0003f4, 0x1000001c, 0x00000000, 0x960300bc, 0x30630001,
  0x14600008, 0x00000000, 0x02002021, 0x00002821, 0x24060004, 0x0e699dfe, 0x00003821, 0x10000011,
  0x00000000, 0x14a0000f, 0x00000000, 0x02002021, 0x0e235a87, 0x240500ad, 0x304400ff, 0x24030001,
  0x54830006, 0x3c034000, 0x3c034059, 0x3463999a, 0xae030094, 0x10000003, 0xae0300d4, 0xae030094,
  0xae0300d4, 0x8fbf000c, 0x8fb00008, 0x03e00008, 0x27bd0010,
];
export const FLEX_SIGNATURE = FLEX_WORDS.map(maskWord);

/** The sheathed controls' × branch, from the buttons' load to its second set_state (EU). */
export const ROLL_CODE = [
  0x8e250484, 0x30a34000, 0x50600018, 0x8e241120, 0x9623049e, 0x28630055, 0x5460000d, 0x02202021,
  0x8623055a, 0x2863004b, 0x146000ef, 0x00000000, 0x02202021, 0x00002821, 0x2406001c, 0x0e699dde,
  0x24070004, 0x10000006, 0x00000000, 0x02202021, 0x00002821, 0x24060008, 0x0e699dde, 0x00003821,
];
export const ROLL_SIGNATURE = ROLL_CODE.map(maskImmediates);

/** Words of the flex, by their index: its calls, and the code the blob rewrites. */
const DISPATCH = 25;
const END = 37;
const RATE = 44;
const REWRITE = 46;
/** The rate check's tail as the blob expects it (blob/perks-apothecary.c, ap_game_code). */
const GAME_CODE = [0x304400ff, 0x24030001, 0x54830006, 0x3c034000, 0x3c034059];
/** The words the × branch is checked by: its button, run, stamina and both set_state calls. */
const ROLL_CHECKS: [number, number][] = [
  [1, 0x30a34000],
  [5, 0x28630055],
  [9, 0x2863004b],
  [14, 0x2406001c],
  [16, 0x24070004],
  [21, 0x24060008],
  [23, 0x00003821],
];

export interface Apothecary {
  /** The dispatcher call, then the rate check (`rf_perks_apothecary_site`). */
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The Apothecary's calls and externs, or why not. */
export function prepareApothecary(gameTask: LoadedOverlay, hasSkill: number): Apothecary | string {
  const task = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  const at = (vaddr: number) => task.readUInt32LE(vaddr - base);
  const segment = { offset: 0, vaddr: base, size: task.length };
  const [flex] = findUnique(task, segment, [FLEX_SIGNATURE], maskWord);
  if (flex == null) return "this game's flex doesn't match";
  const [roll] = findUnique(task, segment, [ROLL_SIGNATURE], maskImmediates);
  if (roll == null) return "this game's roll from the sheathed controls doesn't match";
  const word = (index: number) => at(flex + index * 4);
  const target = (index: number) => jumpTarget(word(index), flex + index * 4);
  if (
    GAME_CODE.some((w, k) => word(REWRITE + k) !== w) ||
    target(RATE) !== hasSkill ||
    word(RATE + 1) !== 0x240500ad
  ) {
    return "this game's flex doesn't match";
  }
  const state = jumpTarget(at(roll + 15 * 4), roll + 15 * 4);
  if (
    ROLL_CHECKS.some(([k, w]) => at(roll + k * 4) !== w) ||
    jumpTarget(at(roll + 22 * 4), roll + 22 * 4) !== state
  ) {
    return "this game's roll from the sheathed controls doesn't match";
  }
  const calls = [DISPATCH, RATE].map((index) => ({
    call: flex + index * 4,
    target: target(index),
    overlay: gameTask,
  }));
  return {
    calls,
    externs: {
      rf_perks_apothecary: 1,
      rf_perks_apothecary_end: target(END),
      rf_perks_apothecary_state: state,
      rf_perks_apothecary_rate: flex + REWRITE * 4,
    },
  };
}
