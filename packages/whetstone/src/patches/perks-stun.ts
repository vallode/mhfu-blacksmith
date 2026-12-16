/**
 * Guild perks Iron Skull and Wyvern Skull (`guild.perks`): more stun before
 * the hunter is dizzy, and the raised mark counts for getting up quickly
 * after a knockdown too (`blob/perks-stun.c`).
 *
 * What the game does (EU `game_task`): the hunter's stun gauge is the s16 at
 * `+0x440`, tested with `lh` then `slti reg, reg, 50` in 14 places: 13 ask
 * whether the hunter is dizzy, the Faint Prob Halved roll's among them, and
 * one gates getting up quickly after a knockdown (EU 0x09A90DB8, its `lh`
 * three words earlier at 0x09A90DAC, the farthest any sits from its
 * `slti`). In two the `lh` sits in a branch-likely's delay slot and the
 * branch lands just before the `slti`. This lists the `slti`s; the blob
 * writes their 50 while a quest runs.
 */
import type { LoadedOverlay } from "../game/load.js";
import { word, writesReg } from "./mips.js";

/** The hunter's stun gauge. */
export const STUN_GAUGE = 0x440;
/** The gauge at which the game makes the hunter dizzy. */
export const STUN_DIZZY = 50;
/** How many tests of it the game has. */
export const STUN_TESTS = 14;

const SLTI = 0x0a;
const LH = 0x21;
/** `beql`, `bnel`, `blezl`, `bgtzl`: the delay slot runs only when the branch is taken. */
const BRANCH_LIKELY = [0x14, 0x15, 0x16, 0x17];

/** The tests' `data` table for the blob (their addresses, 0 last), or why not. */
export function prepareStun(gameTask: LoadedOverlay): { data: Record<string, Buffer> } | string {
  const buf = gameTask.ovl.reader.buf;
  const words = buf.length >>> 2;
  const at = (i: number) => (i >= 0 && i < words ? word(buf, i * 4) : 0);
  const rt = (w: number) => (w >>> 16) & 31;
  const gauge = (w: number) => w >>> 26 === LH && (w & 0xffff) === STUN_GAUGE;
  // Where each branch-likely with a load of the gauge in its delay slot lands, and the register.
  const landings: { to: number; reg: number }[] = [];
  for (let i = 1; i < words; i++) {
    const branch = at(i - 1);
    if (!gauge(at(i)) || !BRANCH_LIKELY.includes(branch >>> 26)) continue;
    landings.push({ to: i + ((branch << 16) >> 16), reg: rt(at(i)) });
  }
  /**
   * The gauge's load for a test at `i` of `reg`: at most 3 words before it
   * (the quick-recovery gate's, above, is that far), into the register the
   * test compares, and with no word in between writing that register, so no
   * unrelated earlier load can pass for the one the test reads.
   */
  const loaded = (i: number, reg: number): boolean =>
    [1, 2, 3].some((back) => {
      const l = at(i - back);
      if (!gauge(l) || rt(l) !== reg) return false;
      for (let k = 1; k < back; k++) if (writesReg(at(i - k), reg)) return false;
      return true;
    });
  const tests: number[] = [];
  for (let i = 0; i < words; i++) {
    const w = at(i);
    const reg = rt(w);
    if (w >>> 26 !== SLTI || (w & 0xffff) !== STUN_DIZZY || ((w >>> 21) & 31) !== reg) continue;
    if (
      loaded(i, reg) ||
      landings.some((l) => l.reg === reg && l.to <= i && l.to >= i - 3)
    ) {
      tests.push(gameTask.ovl.loadBase + i * 4);
    }
  }
  if (tests.length !== STUN_TESTS) return "this game's dizzy checks don't match";
  const table = Buffer.alloc((tests.length + 1) * 4);
  tests.forEach((vaddr, i) => table.writeUInt32LE(vaddr, i * 4));
  return { data: { rf_perks_stun_tests: table } };
}
