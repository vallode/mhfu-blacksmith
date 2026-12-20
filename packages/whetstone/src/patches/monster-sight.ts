/**
 * Flash Bombs on monsters out of their usual areas, for the shared monster
 * code (`blob/monsters.c`) that elites and the Hunter's Pact link.
 *
 * The monster update (EU `game_task` 0x09AC5CEC) calls a test (EU
 * 0x09ADA4D8) of whether the monster's area is on its species' list for
 * the map (the first word of its species entry, a list per map) and it has
 * a floor; only then does it run the rest of its thinking, among it the
 * monster's sight (EU 0x09AC9BB8), which is also where a Flash Bomb's flash
 * is checked against it (EU 0x09AD3DF8). A monster the pact's Hunted or an
 * elite's chase brings to an area its species only passes through (a
 * Rathalos in Forest and Hills' Area 1) fights the hunter there but is
 * never flashed. The blob goes around the test's call and, for an engaged
 * monster over a floor, runs the sight the update skipped.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall } from "./game-hooks.js";
import { findUnique, jumpTarget, maskWord } from "./mips.js";
import { OVL_HEADER_SIZE } from "mhfu-extract/src/container/ovl.js";

/**
 * `jal test; nop; andi v0,v0,0xff; beqz v0,…; nop; lw t9,0(s2);
 * lw t9,0x90(t9); jalr t9; move a0,s2; lbu v1,0x52d(s2); li v0,1;
 * beql v1,v0,…; move a0,s2; jal …; move a0,s2; move a0,s2; jal sight`.
 */
const GATE_SIGNATURE = [
  0x0c000000, 0x00000000, 0x304200ff, 0x10400000, 0x00000000, 0x8e590000, 0x8f390000, 0x0320f809,
  0x02402021, 0x9243052d, 0x24020000, 0x50620000, 0x02402021, 0x0c000000, 0x02402021, 0x02402021,
  0x0c000000,
];
/** Where the sight's call is in the signature, in bytes. */
const SIGHT_CALL = 0x40;

/** As `maskWord`, and branches' offsets too. */
const mask = (word: number): number => {
  const op = word >>> 26;
  return op === 0x04 || op === 0x14 ? (word & 0xffff0000) >>> 0 : maskWord(word);
};

export interface SightGate {
  /** The update's call of the area test, for hook 8. */
  call: LoaderCall;
  externs: { rf_sight_gate: number; rf_monster_sight: number };
}

/** The monster update's area test and sight, or why not. */
export function findSightGate(gameTask: LoadedOverlay): SightGate | string {
  const { ovl } = gameTask;
  const buf = ovl.reader.buf;
  const segment = {
    offset: OVL_HEADER_SIZE,
    vaddr: ovl.loadBase + OVL_HEADER_SIZE,
    size: (buf.length - OVL_HEADER_SIZE) & ~3,
  };
  const [at] = findUnique(buf, segment, [GATE_SIGNATURE], mask);
  if (at == null) return "game_task's monster sight call doesn't match";
  const word = (vaddr: number) => buf.readUInt32LE(vaddr - ovl.loadBase);
  const gate = jumpTarget(word(at), at);
  const sight = jumpTarget(word(at + SIGHT_CALL), at + SIGHT_CALL);
  return {
    call: { call: at, target: gate, overlay: gameTask },
    externs: { rf_sight_gate: gate, rf_monster_sight: sight },
  };
}
