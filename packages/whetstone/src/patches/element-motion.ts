/**
 * Element by motion value (`weapons.elementMotion`): a Blademaster hit's
 * element grows on a curve with its motion value over a threshold,
 * `min(4, (mv / threshold)^1.5)` when that's more than 1, so every swing of a
 * slow weapon carries more element and its big hits much more without turning
 * top-end charges into elemental nukes (at 26, a Great Sword's side slash
 * 1.6 times as much, its draw slash 2.5 times, Hammer superpound 3.95 times,
 * and Hammer golfswing / GS level 2–3 charges capped at 4 times), while fast
 * weapons' small hits stay as they were. Status grows linearly in step with
 * the motion value over the same threshold.
 *
 * What the game does (found on the EU disc, the same code on JP):
 *
 * - Each melee swing builds an attack in `game_task` (EU 0x09B6834C,
 *   `(attack)`). It copies the move's 24-byte row
 *   from the motion value table (EU 0x09BFBEF8, pointed to from
 *   0x09BFC948) to the attack's `+0x1C`, so the motion value is the u8 at
 *   `+0x1E`.
 * - It then asks an EBOOT getter `(hunter, kind)` (EU 0x088DA398) for the
 *   equipped weapon's fire, water, thunder, dragon and ice (kinds 0 to 3
 *   and 7), and every third swing (the hunter's frame counter at `+0x322`)
 *   for poison, paralysis and sleep (4 to 6). Each one it has sets a flag
 *   in the attack's `+0x28` and its value (a tenth of what the game shows)
 *   in the u8 at `+0x2A`. The same function later multiplies `+0x2A` by
 *   1.125 for Element/Status Attack Up skills, clamped to 255.
 * - When the attack hits a monster, `game_sub`'s hit function (EU
 *   0x09C43458) turns `+0x2A` into a float for the element the attack has
 *   and multiplies it by the part's elemental hitzone over 100
 *   (`ELEMENT_READS`); status buildup runs in `game_sub` (EU 0x09C44F08,
 *   `STATUS_BUILDUP`), adding `+0x2A` into the monster's s16 buildup counters.
 *
 * Both elements and statuses are scaled in `game_sub`, AFTER Element/Status
 * Attack Up and with no u8 255 cap, sharing one `baseMv` helper inside
 * `ELEMENT_READS`:
 *
 * - `baseMv` works back the pre-critical, pre-Demon-Mode (`+0x31 == 0`,
 *   `+0x32 == 0x12`, Dual Blades Demon Mode's 1.35× multiplier) motion value,
 *   and returns it if the attack is a Blademaster hunter's weapon motion row
 *   (types 0 to 3 at `+0x1F`, owner kind 0 at `+0x0F`, owner `+0x4E9 == 5`)
 *   above `threshold`, or `threshold` otherwise.
 * - `ELEMENT_READS` scales elements as `value × f × √f` (`f = mv / threshold`).
 * - `STATUS_BUILDUP` calls `baseMv` for Sleep (1), Poison (2) and Paralysis (4)
 *   and adds `round(value × mv / threshold)` directly into the s16 buildup
 *   counters, leaving KO (8), hunter-targeted statuses, kicks, Felyne comrades
 *   and Gunner shots unchanged. `game_task`'s affinity code is untouched.
 */
import { OVL_HEADER_SIZE, type OvlFile } from "mhfu-extract/src/container/ovl.js";
import type { Edits } from "../edits.js";
import type { LoadedOverlay } from "../game/load.js";
import type { Report } from "../report.js";
import {
  ADDIU,
  ADDU,
  ANDI,
  Assembler,
  BEQ,
  BEQL,
  BNE,
  BNEL,
  JR,
  LBU,
  LH,
  LHU,
  LUI,
  R,
  RA,
  REGIMM,
  SH,
  SLL,
  SLTIU,
  floatBits,
} from "./mips.js";

const MULTU = 0x19;
const DIVU = 0x1b;
const MFLO = 0x12;
const BGEZAL = 0x11;

/**
 * Where `game_sub`'s hit function (EU 0x09C43458, JP 0x09C3E448) reads the
 * attack's element (EU 0x09C4383C, JP 0x09C3E82C, the same words): for each
 * element flag in `+0x28` it turns the u8 at `+0x2A` into a float (fire
 * `$f24`, water `$f22`, ice `$f20`, thunder `$f23`, dragon `$f21`). The attack
 * is `$s5`, its owner `$s4` (null for none). `0x09C43840` is a branch target,
 * with `$v0` the flags.
 */
export const ELEMENT_READS = [
  0x96a20028, 0x30430010, 0x5060000e, 0x30430020, 0x92a3002a, 0x04620005, 0x00032042, 0x44830000,
  0x10000007, 0x46800620, 0x00032042, 0x30630001, 0x00832025, 0x44840000, 0x46800620, 0x4618c600,
  0x30430020, 0x5060000e, 0x30430080, 0x92a3002a, 0x04620005, 0x00032042, 0x44830000, 0x10000007,
  0x468005a0, 0x00032042, 0x30630001, 0x00832025, 0x44840000, 0x468005a0, 0x4616b580, 0x30430080,
  0x5060000e, 0x30430040, 0x92a3002a, 0x04620005, 0x00032042, 0x44830000, 0x10000007, 0x46800520,
  0x00032042, 0x30630001, 0x00832025, 0x44840000, 0x46800520, 0x4614a500, 0x30430040, 0x5060000e,
  0x30420100, 0x92a3002a, 0x04620005, 0x00032042, 0x44830000, 0x10000007, 0x468005e0, 0x00032042,
  0x30630001, 0x00832025, 0x44840000, 0x468005e0, 0x4617bdc0, 0x30420100, 0x5040000e, 0x02a02021,
  0x92a2002a, 0x04420005, 0x00021842, 0x44820000, 0x10000007, 0x46800560, 0x00021842, 0x30420001,
  0x00621825, 0x44830000, 0x46800560, 0x4615ad40,
];

/**
 * `game_sub`'s status buildup function (EU 0x09C44F08, `(monster=$a0, attack=$a1)`):
 * adds `+0x2A` into the target's s16 counters for Poison (`+0x390`, or a hunter's
 * `+0x1118`), Paralysis (`+0x392`), Sleep (`+0x38C`), the tranquilizer (`+0x38E`), and hunter
 * statuses (`0x200`..`0x1000`). Pure register/offset code, identical across discs.
 */
export const STATUS_BUILDUP = [
  0x94a30028, 0x30630002, 0x50600013, 0x94a30028, 0x90a6002d, 0x30c30080, 0x5060000b, 0x90a6002a,
  0x908301e9, 0x14600007, 0x00000000, 0x30c3007f, 0x7c033620, 0x84831118, 0x00661821, 0x10000005,
  0xa4831118, 0x90a6002a, 0x84830390, 0x00661821, 0xa4830390, 0x94a30028, 0x30630004, 0x50600006,
  0x94a30028, 0x90a6002a, 0x84830392, 0x00661821, 0xa4830392, 0x94a30028, 0x30630001, 0x50600006,
  0x94a30028, 0x90a6002a, 0x8483038c, 0x00661821, 0xa483038c, 0x94a30028, 0x30630008, 0x50600006,
  0x908301e9, 0x90a6002a, 0x8483038e, 0x00661821, 0xa483038e, 0x908301e9, 0x1460001d, 0x00000000,
  0x94a30028, 0x30630200, 0x50600006, 0x94a30028, 0x90a6002a, 0x84831100, 0x00661821, 0xa4831100,
  0x94a30028, 0x30630400, 0x50600004, 0x94a30028, 0x24030708, 0xa48310fc, 0x94a30028, 0x30630800,
  0x50600004, 0x94a30028, 0x24030708, 0xa4831110, 0x94a30028, 0x30631000, 0x10600005, 0x00000000,
  0x90a5002a, 0x8483110c, 0x00651821, 0xa483110c, 0x03e00008, 0x00000000,
];

function findExact(ovl: OvlFile, words: readonly number[]): number | null {
  const buf = ovl.reader.buf;
  let found: number | null = null;
  for (let at = OVL_HEADER_SIZE; at + words.length * 4 <= buf.length; at += 4) {
    let match = true;
    for (let k = 0; k < words.length; k++) {
      if (buf.readUInt32LE(at + k * 4) !== words[k]) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    if (found !== null) return null;
    found = at;
  }
  return found;
}

/** Where the element reads are in `game_sub`, as a file offset, or null if not found once. */
export function findElementReads(ovl: OvlFile): number | null {
  return findExact(ovl, ELEMENT_READS);
}

/** Where the status buildup function is in `game_sub`, as a file offset, or null if not found once. */
export function findStatusBuildup(ovl: OvlFile): number | null {
  return findExact(ovl, STATUS_BUILDUP);
}

/** Dual Blades Demon Mode's `+0x32` mark when the swing builder multiplied mv by 1.35 (`+0x31` is 0). */
const DEMON_MODE_MARK = 0x12;

/** A Blademaster's weapon: the hunter's `+0x4E9` (the weapon getter's test). */
const BLADEMASTER = 5;

/** Word offset of the shared `baseMv` helper inside `assembleElementReads`. */
export const BASE_MV_WORD = 36;

function assertThreshold(threshold: number): void {
  if (
    !Number.isInteger(threshold) ||
    threshold < 1 ||
    threshold > 0x7ffe ||
    (floatBits(threshold) & 0xffff) !== 0
  ) {
    throw new Error(`Invalid elementMotionFrom threshold: ${threshold}`);
  }
}

/**
 * The element reads (76 words), plus the shared `baseMv(attack=$a1, owner=$t9)`
 * leaf helper at `BASE_MV_WORD` that both `ELEMENT_READS` and `STATUS_BUILDUP`
 * call. Each element becomes `value × min(4, (mv / threshold)^1.5)` as a float
 * when a Blademaster hunter's weapon swing (types 0–3 at `+0x1F`) has a
 * pre-crit, pre-Demon-Mode motion value over `threshold`, and `value` otherwise.
 * Uses `$ra`, `$v1`, `$a0`, `$a1`, `$t9`, `$at`, `$f0` and `$f1`, all clobbered
 * by the `jal` immediately after `ELEMENT_READS`.
 */
export function assembleElementReads(threshold: number): number[] {
  assertThreshold(threshold);
  const a = new Assembler();
  const { zero, at, v0, v1, a0, a1, t9 } = R;
  const s4 = 20;
  const s5 = 21;
  // First integer mv where (mv / threshold)^1.5 >= 4.0 (i.e. mv / threshold >= 4^(2/3)).
  const capMv = Math.min(0x7fff, Math.ceil(threshold * Math.cbrt(16)));
  const move = (rd: number, rs: number) => a.r(rs, zero, rd, 0, ADDU);
  const cop1 = (word: number) => a.emit(word);
  const mtc1 = (rt: number, fs: number) => cop1(0x44800000 | (rt << 16) | (fs << 11));
  const cvtSW = (fd: number, fs: number) => cop1(0x46800020 | (fs << 11) | (fd << 6));
  const divS = (fd: number, fs: number, ft: number) =>
    cop1(0x46000003 | (ft << 16) | (fs << 11) | (fd << 6));
  const mulS = (fd: number, fs: number, ft: number) =>
    cop1(0x46000002 | (ft << 16) | (fs << 11) | (fd << 6));
  const sqrtS = (fd: number, fs: number) => cop1(0x46000004 | (fs << 11) | (fd << 6));
  const movS = (fd: number, fs: number) => cop1(0x46000006 | (fs << 11) | (fd << 6));

  a.i(LHU, s5, v0, 0x28); // the game's own first word (branch target at +4 has $v0 set)
  move(t9, s4);
  a.branch(REGIMM, zero, BGEZAL, "baseMv"); // bal baseMv($a1=attack, $t9=owner) -> $a0
  move(a1, s5);
  a.i(LBU, s5, v1, 0x2a);
  // value × min(4.0, f × √f), f = $a0 / threshold: 1 exactly when $a0 is threshold.
  a.i(LUI, zero, a1, 0x4080); // 4.0f
  a.i(SLTIU, a0, at, capMv);
  a.branch(BEQL, at, zero, "scale");
  mtc1(a1, 0); // delay slot (taken only when $a0 >= capMv): $f0 = 4.0f
  mtc1(a0, 0);
  cvtSW(0, 0);
  a.i(LUI, zero, a1, floatBits(threshold) >>> 16);
  mtc1(a1, 1);
  divS(0, 0, 1);
  sqrtS(1, 0);
  mulS(0, 0, 1);
  a.label("scale");
  mtc1(v1, 1);
  cvtSW(1, 1);
  mulS(0, 1, 0);
  for (const [flag, reg] of [
    [0x10, 24],
    [0x20, 22],
    [0x80, 20],
    [0x40, 23],
    [0x100, 21],
  ] as const) {
    a.i(ANDI, v0, v1, flag);
    a.branch(BNEL, v1, zero, `skip${flag}`);
    movS(reg, 0);
    a.label(`skip${flag}`);
  }
  a.branch(BEQ, zero, zero, "end");
  a.emit(0);

  if (a.length !== BASE_MV_WORD) {
    throw new Error(`baseMv landed at word ${a.length}, expected ${BASE_MV_WORD}`);
  }
  // Shared leaf helper: baseMv(attack=$a1, owner=$t9) -> $a0.
  // Preserves $v0, $a1, $a2, $t0-$t8, $s0-$s7; clobbers only $a0, $v1, $at, $t9.
  a.label("baseMv");
  a.i(LBU, a1, a0, 0x1e);
  // Undo Dual Blades Demon Mode's 1.35× (+0x31 == 0, +0x32 == 0x12): ceil(20x / 27).
  a.i(LBU, a1, at, 0x32);
  a.i(ADDIU, zero, v1, DEMON_MODE_MARK);
  a.branch(BNE, at, v1, "noDemon");
  a.i(LBU, a1, at, 0x31);
  a.branch(BNE, at, zero, "noDemon");
  a.r(0, a0, v1, 4, SLL);
  a.r(0, a0, at, 2, SLL);
  a.r(v1, at, a0, 0, ADDU);
  a.i(ADDIU, a0, a0, 26);
  a.i(ADDIU, zero, v1, 27);
  a.r(a0, v1, 0, 0, DIVU);
  a.r(0, 0, a0, 0, MFLO);
  a.label("noDemon");
  // Undo critical (+0x2B bit 0x80: ceil(4x/5)) or negative crit (0x40: ceil(4x/3)).
  a.i(LBU, a1, at, 0x2b);
  a.i(ANDI, at, v1, 0x80);
  a.branch(BNEL, v1, zero, "uncrit");
  a.i(ADDIU, zero, v1, 5);
  a.i(ANDI, at, v1, 0x40);
  a.branch(BEQ, v1, zero, "check");
  a.i(ADDIU, zero, v1, 3);
  a.label("uncrit"); // a0 = (4 * a0 + v1 - 1) / v1
  a.r(0, a0, a0, 2, SLL);
  a.r(a0, v1, a0, 0, ADDU);
  a.i(ADDIU, a0, a0, -1);
  a.r(a0, v1, 0, 0, DIVU);
  a.r(0, 0, a0, 0, MFLO);
  a.label("check");
  a.i(SLTIU, a0, at, threshold + 1);
  a.branch(BNE, at, zero, "plain");
  a.i(LBU, a1, at, 0x1f); // motion row types 0..3 only (0xB is fixed damage)
  a.i(SLTIU, at, at, 4);
  a.branch(BEQ, at, zero, "plain");
  a.i(ADDIU, zero, v1, BLADEMASTER);
  a.branch(BEQ, t9, zero, "plain");
  a.i(LBU, a1, at, 0x0f); // owner kind: 0 a hunter
  a.branch(BNE, at, zero, "plain");
  a.i(LBU, t9, at, 0x4e9); // Blademaster weapon == 5 (safe: t9 != 0)
  a.branch(BEQ, at, v1, "ret");
  a.emit(0);
  a.label("plain");
  a.i(ADDIU, zero, a0, threshold);
  a.label("ret");
  a.r(RA, zero, zero, 0, JR);
  a.emit(0);

  const room = ELEMENT_READS.length;
  if (a.length > room) {
    throw new Error(`Element reads are ${a.length} words, room for ${room}`);
  }
  while (a.length < room) a.emit(0);
  a.label("end");
  return a.link();
}

/**
 * `game_sub`'s status buildup (`STATUS_BUILDUP`, 78 words): calls `baseMv` at
 * `baseMvVaddr` for Poison (1), Paralysis (2) and Sleep (4) and adds
 * `round(value × mv / threshold)` directly into the monster's s16 buildup
 * counters (after Status Atk Up, with no u8 255 cap). KO (8) and hunter
 * statuses keep their unscaled `+0x2A` value.
 */
export function assembleStatusBuildup(threshold: number, baseMvVaddr: number): number[] {
  assertThreshold(threshold);
  const a = new Assembler();
  const { zero, v0, a0, a1, a2, a3, t0, t1, t2, t3, t8, t9 } = R;
  const move = (rd: number, rs: number) => a.r(rs, zero, rd, 0, ADDU);

  // $a0 = target entity, $a1 = attack, $s4 ($20) = attacker owner in game_sub's hit function.
  // (The only other caller in game_sub is fixed-damage type 0x0B, which baseMv rejects
  // before dereferencing $t9.)
  const s4 = 20;
  a.i(LHU, a1, t0, 0x28); // flags
  a.i(LBU, a1, a2, 0x2a); // unscaled status value (already after Status Atk Up)
  move(a3, a2); // scaled status value (defaults to unscaled)
  a.i(ANDI, t0, t1, 7); // Poison (1), Paralysis (2), Sleep (4)
  a.branch(BEQ, t1, zero, "apply");
  move(v0, a0); // save target entity in $v0 (preserved by baseMv)
  move(t9, s4); // attacker owner pointer for baseMv
  move(t8, RA); // save return address (preserved by baseMv)
  a.jal(baseMvVaddr);
  a.emit(0);
  a.r(a2, a0, 0, 0, MULTU); // raw * effective_mv (threshold when unscaled)
  move(RA, t8);
  move(a0, v0);
  a.i(ADDIU, zero, t1, threshold);
  a.r(0, 0, a3, 0, MFLO);
  a.i(ADDIU, a3, a3, threshold >> 1);
  a.r(a3, t1, 0, 0, DIVU);
  a.r(0, 0, a3, 0, MFLO);

  // Apply all status flags identically to vanilla STATUS_BUILDUP.
  a.label("apply");
  // Poison (0x02; labelled "para" below): hunter special (+0x2D bit 0x80) when target[0x1E9] == 0, else +0x390.
  a.i(ANDI, t0, t1, 2);
  a.branch(BEQ, t1, zero, "sleep");
  a.i(LBU, a0, t2, 0x1e9); // delay slot: always loads target[0x1E9] (0 = hunter)
  a.i(LBU, a1, t1, 0x2d);
  a.i(ANDI, t1, t3, 0x80);
  a.branch(BEQ, t3, zero, "paraMonster");
  a.i(ANDI, t1, t1, 0x7f);
  a.branch(BNE, t2, zero, "paraMonster");
  a.emit(0);
  a.i(LH, a0, t3, 0x1118);
  a.r(t3, t1, t3, 0, ADDU);
  a.branch(BEQ, zero, zero, "sleep");
  a.i(SH, a0, t3, 0x1118);
  a.label("paraMonster");
  a.i(LH, a0, t3, 0x390);
  a.r(t3, a3, t3, 0, ADDU);
  a.i(SH, a0, t3, 0x390);

  // Paralysis (0x04 -> +0x392), Sleep (0x01 -> +0x38C) and the tranquilizer (0x08 -> +0x38E,
  // unscaled), under the labels "sleep", "poison" and "ko".
  const addStatus = (name: string, next: string, flag: number, offset: number, valReg: number) => {
    a.label(name);
    a.i(ANDI, t0, t1, flag);
    a.branch(BEQ, t1, zero, next);
    a.i(LH, a0, t3, offset);
    a.r(t3, valReg, t3, 0, ADDU);
    a.i(SH, a0, t3, offset);
  };
  addStatus("sleep", "poison", 4, 0x392, a3);
  addStatus("poison", "ko", 1, 0x38c, a3);
  addStatus("ko", "hunterCheck", 8, 0x38e, a2);

  // Hunter-only statuses when target[0x1E9] == 0.
  a.label("hunterCheck");
  a.branch(BNE, t2, zero, "done");
  a.i(ANDI, t0, t1, 0x200);
  a.branch(BEQ, t1, zero, "h400");
  a.i(LH, a0, t3, 0x1100);
  a.r(t3, a2, t3, 0, ADDU);
  a.i(SH, a0, t3, 0x1100);
  a.label("h400");
  a.i(ANDI, t0, t1, 0x400);
  a.i(ADDIU, zero, t3, 1800);
  a.branch(BNEL, t1, zero, "h800");
  a.i(SH, a0, t3, 0x10fc);
  a.label("h800");
  a.i(ANDI, t0, t1, 0x800);
  a.branch(BNEL, t1, zero, "h1000");
  a.i(SH, a0, t3, 0x1110);
  a.label("h1000");
  a.i(ANDI, t0, t1, 0x1000);
  a.branch(BEQ, t1, zero, "done");
  a.i(LH, a0, t3, 0x110c);
  a.r(t3, a2, t3, 0, ADDU);
  a.i(SH, a0, t3, 0x110c);
  a.label("done");
  a.r(RA, zero, zero, 0, JR);
  a.emit(0);

  const room = STATUS_BUILDUP.length;
  if (a.length > room) {
    throw new Error(`Status buildup is ${a.length} words, room for ${room}`);
  }
  while (a.length < room) a.emit(0);
  return a.link();
}

const TITLE = "Element by motion value";

/** Writes the patch into `game_sub`, or says why it can't. */
export function patchElementMotion(
  _gameTask: LoadedOverlay,
  gameSub: LoadedOverlay,
  threshold: number,
  edits: Edits,
): Report {
  const reads = findElementReads(gameSub.ovl);
  const status = findStatusBuildup(gameSub.ovl);
  if (reads === null || status === null) {
    const part = reads === null ? "element" : "status";
    return {
      title: TITLE,
      notes: [`Not applied: this disc's game_sub ${part} code doesn't match.`],
      lines: [],
      summary: `${TITLE}: not applied (game_sub's ${part} code doesn't match)`,
    };
  }
  const sub = edits.overlay(gameSub);
  const baseMvVaddr = (gameSub.ovl.loadBase + reads + BASE_MV_WORD * 4) >>> 0;
  assembleElementReads(threshold).forEach((w, k) => sub.writeUInt32LE(w, reads + k * 4));
  assembleStatusBuildup(threshold, baseMvVaddr).forEach((w, k) =>
    sub.writeUInt32LE(w, status + k * 4),
  );
  const factor = (mv: number) => Math.max(1, (mv / threshold) ** 1.5).toFixed(1);
  return {
    title: TITLE,
    notes: [
      `A Blademaster swing carries its weapon's element times (motion value / ${threshold})^1.5, when that's more than 1: a Great Sword's side slash (motion value 36) ${factor(36)} times as much, its draw slash (48) ${factor(48)}, its level 3 charge (110) ${factor(110)}; a hit with motion value ${threshold} or less (Dual Blades hits are 6 to 25) the same as before. Status builds up times motion value / ${threshold} with no cap.`,
      "The weapon screens show the usual values. Both run in game_sub after Element/Status Attack Up skills and use the motion value before any critical hit or Dual Blades Demon Mode, so affinity changes neither.",
    ],
    lines: [],
    summary: `${TITLE}: from motion value ${threshold}`,
  };
}
