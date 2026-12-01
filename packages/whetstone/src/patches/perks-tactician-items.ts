/**
 * Guild perks' tactician-items track: the Tactician's bombs and combining.
 * The blob code is `blob/perks-tactician-items.c`, included by `perks.c`; this
 * finds the calls of hook 8 it answers, per disc.
 *
 * What the game does (EU, and the JP (FUC) disc's same code elsewhere):
 *
 * - `combine(object, &amount, hunter, item1, item2, 0)` (EU 0x0885B82C)
 *   asks its rate function (EU 0x0885BDAC) for the recipe's chance, then
 *   rolls `(rand16 mod 100) < rate`. The rate is a signed byte. Flash Bomb's
 *   recipe is items 63 and 252, Sonic Bomb's 35 and 266 (data/mhfu/combinations.json).
 *   An owned Tactician answers the rate call with 100 for those two pairs.
 * - The bomb spawner (EU 0x09B82110) asks `has_skill(hunter, 0x45)`
 *   (Bombardier) at EU 0x09B82504, then scales the bomb's power (+0x1E) by
 *   1.5 and clamps it; a second check at EU 0x09B82684 sets the Bombardier
 *   flag (+0x8A). An owned Demolitionist answers 1 at both, so barrel bombs
 *   hit for 1.5x without the armor skill (and the two don't stack).
 *
 * Weighted Knives, Remote Detonation and Quick Trapper are left out: the
 * knife's projectile row, the bomb's fuse and the trap action id are not
 * proven.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall, HookSites } from "./game-hooks.js";
import { findUnique, jumpTarget, maskImmediates } from "./mips.js";

/** A site no call has, for a track whose call didn't go in (`mods.ts`'s NO_SITE). */
const NO_SITE = 0xffff;

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

/** combine()'s start (EU 0x0885B82C), every immediate masked. */
export const COMBINE_SIGNATURE = [
  0x27bd0000, 0xafbf0000, 0xafb60000, 0xafb50000, 0xafb40000, 0xafb30000, 0xafb20000, 0xafb10000,
  0xafb00000, 0x01208021, 0x00e09021, 0x00a0a021, 0x00c09821, 0x01008821, 0x3a020000, 0x0080b021,
  0x2c480000, 0x02402821, 0x02203021, 0x00003821, 0x0c000000, 0x00004821, 0x0040a821, 0x56a00000,
  0x02c02021, 0x10000000, 0x24020000, 0x02402821, 0x02203021, 0x0c000000, 0x02003821, 0x7c02b420,
] as const;
/** Its rate call (`jal rate(object, item1, item2, 0)`), from the function's start. */
const COMBINE_RATE_CALL = 0x74;
/** The rate call's delay slot: `move $7, $16` (the last argument, 0). */
const COMBINE_RATE_DELAY = 0x02003821;

/** The bomb spawner's first Bombardier check (EU 0x09B82504), with 32 bytes before it. */
export const BOMB_SIGNATURE = [
  0x8c440000, 0x24060000, 0x00003821, 0x00004821, 0x268a0000, 0x0c000000, 0x00a05821, 0x02602021,
  0x0c000000, 0x24050000, 0x30440000, 0x24030000, 0x14830000, 0x00000000, 0x92830000, 0x04620000,
  0x00032042, 0x44830000, 0x10000000, 0x46800000,
] as const;
/** The first check's call, from the signature's start. */
const BOMB_CALL = 0x20;
/** `lbu $3, 0x1e($s4)` after the first check: its power. */
const BOMB_POWER = 0x9283001e;
/** `lui $3, 0x3fc0` after it: the 1.5x multiplier. */
const BOMB_SCALE = 0x3c033fc0;
/** The second check's `sb $3, 0x8a($s4)`: its Bombardier flag. */
const BOMB_FLAG = 0xa283008a;

export interface TacticianItems {
  externs: Record<string, number>;
  /** Hook 8's calls, in order: the rate call, then the two Bombardier checks. */
  calls: HookCall[];
  /** Where each call's site extern goes, by its index in `calls`. */
  sites: { name: string; index: number }[];
  notes: string[];
}

/** The track's calls and externs, or none, with notes saying what's missing. */
export function prepareTacticianItems(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  sites: HookSites,
): TacticianItems {
  const notes: string[] = [];
  const calls: HookCall[] = [];
  const sitesOut: { name: string; index: number }[] = [];
  const externs: Record<string, number> = {
    rf_perks_tactician_items: 0,
    rf_perks_tactician_items_tactician: 0,
    rf_perks_tactician_items_bombs: 0,
    rf_perks_tactician_items_site: NO_SITE,
    rf_perks_tactician_items_tactician_site: NO_SITE,
    rf_perks_tactician_items_bombs_site: NO_SITE,
    rf_perks_tactician_items_bombs_flag_site: NO_SITE,
  };

  // Tactician: combine()'s rate call.
  const [combine] = findUnique(vanillaEboot, sites.segment, [COMBINE_SIGNATURE], maskImmediates);
  const ebootAt = (vaddr: number) => sites.segment.offset + (vaddr - sites.segment.vaddr);
  if (combine == null) {
    notes.push("Tactician isn't in: this disc's combine code doesn't match.");
  } else {
    const call = combine + COMBINE_RATE_CALL;
    const jal = word(vanillaEboot, ebootAt(call));
    if (jal >>> 26 !== 0x03 || word(vanillaEboot, ebootAt(call) + 4) !== COMBINE_RATE_DELAY) {
      notes.push("Tactician isn't in: this disc's combine rate call doesn't match.");
    } else {
      const site = calls.length;
      calls.push({ call, target: jumpTarget(jal, call) });
      sitesOut.push({ name: "rf_perks_tactician_items_tactician_site", index: site });
      externs.rf_perks_tactician_items_tactician = 1;
    }
  }

  // Demolitionist: the spawner's two Bombardier checks.
  const game = gameTask.ovl.reader.buf;
  const base = gameTask.ovl.loadBase;
  const [bombWindow] = findUnique(
    game,
    { offset: 0, vaddr: base, size: game.length },
    [BOMB_SIGNATURE],
    maskImmediates,
  );
  if (bombWindow == null) {
    notes.push("Demolitionist isn't in: this disc's bomb code doesn't match.");
  } else {
    const at = (vaddr: number) => vaddr - base;
    const first = bombWindow + BOMB_CALL;
    const firstJal = word(game, at(first));
    const target = firstJal >>> 26 === 0x03 ? jumpTarget(firstJal, first) : 0;
    let second = 0;
    for (let pc = first + 4; pc < first + 0x200; pc += 4) {
      const w = word(game, at(pc));
      if (w >>> 26 !== 0x03 || word(game, at(pc) + 4) !== 0x24050045) continue;
      if (jumpTarget(w, pc) === target && word(game, at(pc) + 0x18) === BOMB_FLAG) {
        second = pc;
        break;
      }
    }
    if (
      !target ||
      word(game, at(first) + 4) !== 0x24050045 ||
      word(game, at(first) + 0x18) !== BOMB_POWER ||
      word(game, at(first) + 0x44) !== BOMB_SCALE ||
      !second
    ) {
      notes.push("Demolitionist isn't in: this disc's Bombardier checks don't match.");
    } else {
      const site = calls.length;
      calls.push({ call: first, target, overlay: gameTask });
      calls.push({ call: second, target, overlay: gameTask });
      sitesOut.push({ name: "rf_perks_tactician_items_bombs_site", index: site });
      sitesOut.push({ name: "rf_perks_tactician_items_bombs_flag_site", index: site + 1 });
      externs.rf_perks_tactician_items_bombs = 1;
    }
  }

  if (calls.length) {
    externs.rf_perks_tactician_items = 1;
    sitesOut.unshift({ name: "rf_perks_tactician_items_site", index: 0 });
  }
  return { externs, calls, sites: sitesOut, notes };
}
