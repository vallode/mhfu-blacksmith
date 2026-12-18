/**
 * The Hunter's Pact's Winded and Exhausted (`blob/pact-keep.c`, `rest_call`):
 * the hunter's stamina recovery, which they slow or stop while a large
 * monster sees the hunter.
 *
 * What the game does (EU; found by signature on the other discs): each
 * frame, the hunter's update in `game_task` (EU 0x09A694E0) looks at the
 * hunter's state (`+0x298`, `+0x299`) and, unless it's one that keeps
 * stamina where it is, calls `stamina_add(hunter, 2)` (EU 0x09A6A1D0),
 * which adds to the stamina (`+0x55A`) and holds it between 0 and the bar's
 * length (`+0x62E`). There are seven such calls, one for each branch of
 * the state, all with the `li $a1, 2` the block starts with still in
 * `$a1`; the block ends with the run's drain, `stamina_use(hunter, -1)`.
 * The game's other gains (a drink's, a rest's) are elsewhere and left alone.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { LoaderCall } from "../mods.js";
import { findUnique, jumpTarget, maskImmediates } from "./mips.js";

/**
 * The block's start (EU 0x09A694E0): `lbu $v1, 0x298($s0); li $a2, 3;
 * beq $v1, $a2, …; nop; li $a1, 2`, its immediates masked.
 */
const RECOVERY_SIGNATURE = [0x92030298, 0x24060003, 0x10660087, 0x00000000, 0x24050002].map(
  maskImmediates,
);
const STATE = 0x92030298;
const GAIN = 0x24050002;
/** `li $a1, -1`, the delay slot of the run's drain, which ends the block. */
const DRAIN = 0x2405ffff;
/** How far the block can reach, in words. */
const REACH = 200;
const RECOVERY_CALLS = 7;
/** `stamina_add`'s loads and store of the stamina and its bar: `lh $v1, 0x55A($s1)`, `sh $v1, 0x55A($s1)`, `lh $a0, 0x62E($s1)`. */
const STAMINA_WORDS = [0x8623055a, 0xa623055a, 0x8624062e];
const STAMINA_ADD_WORDS = 40;

export interface Recovery {
  /** `stamina_add`, the calls' target (`rf_pact_rest`). */
  target: number;
  /** The seven calls, through hook 8. */
  calls: LoaderCall[];
}

/** The stamina recovery's calls in `game_task`, or why they can't be had. */
export function findRecovery(gameTask: LoadedOverlay): Recovery | string {
  const { reader, loadBase } = gameTask.ovl;
  const buf = reader.buf;
  const at = (vaddr: number) => buf.readUInt32LE(vaddr - loadBase);
  const [start] = findUnique(
    buf,
    { offset: 0, vaddr: loadBase, size: buf.length },
    [RECOVERY_SIGNATURE],
    maskImmediates,
  );
  const why = "this game's stamina recovery doesn't match";
  if (start == null || at(start) !== STATE || at(start + 16) !== GAIN) return why;
  const calls: number[] = [];
  let target: number | null = null;
  let ended = false;
  for (let k = 5; k < REACH; k++) {
    const vaddr = start + k * 4;
    if (vaddr + 8 > loadBase + buf.length) return why;
    const w = at(vaddr);
    if (w >>> 26 !== 0x03) continue;
    ended = at(vaddr + 4) === DRAIN;
    if (ended) break;
    const to = jumpTarget(w, vaddr);
    if (target === null) target = to;
    if (to !== target) return why;
    calls.push(vaddr);
  }
  if (!ended || target === null || calls.length !== RECOVERY_CALLS) return why;
  if (target < loadBase || target + STAMINA_ADD_WORDS * 4 > loadBase + buf.length) return why;
  const body = Array.from({ length: STAMINA_ADD_WORDS }, (_, k) => at(target! + k * 4));
  if (!STAMINA_WORDS.every((w) => body.includes(w))) return why;
  return {
    target,
    calls: calls.map((call) => ({ call, target: target!, overlay: gameTask })),
  };
}
