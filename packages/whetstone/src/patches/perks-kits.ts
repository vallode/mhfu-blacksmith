/**
 * Guild perks, the kits (`guild.perks`: Pickaxe Kit, Mega Pickaxe Kit,
 * Bugnet Kit, Mega Bugnet Kit) and the gates' tool/gather counters. The blob
 * code is `blob/perks-kits.c`; this finds what it needs per disc.
 *
 * What the game does (EU; the JP (FUC) disc has the same code lower down;
 * every address here is found by signature on both):
 *
 * - The gather button's use-at-spot function (EU 0x09AA6D70) looks up the
 *   nearest point (`jal` EU 0x09A6F390), then tests the selected pouch slot's
 *   item ID: mine 0x90/0x91/0x92/0x4C9, bug 0x94/0x95/0x96/0x4CA. It reads
 *   the slot with `pouch_slot(save, hunter+0x648)` (EBOOT 0x08856884) from
 *   four places: the mine test and set (EU 0x09AA6EB8, 0x09AA7134) and the
 *   bug test and set (EU 0x09AA71B0, 0x09AA722C). A kit answers a test/set
 *   call with a slot holding its Iron or Mega tool, so the game runs its own
 *   action and sets `hunter+0x694` from it.
 * - `pouch_slot` is `save + (slot < 25 ? slot : 0) * 4 + 0x6AEA6`, the 25
 *   four-byte slots (u16 item, u16 count).
 * - The break's consume is EU 0x09AA1218, `tool_use(hunter, hunter+0x694,
 *   -1, 0)` (EBOOT 0x088D72A4), reached only when the roll breaks. The blob
 *   counts the tool there.
 * - A completed gather's item roll is the call the gathering track hooks (EU
 *   0x09AAAB28); the hand-off counts it there.
 *
 * All five new hook-8 calls are in `game_task`, so they cost the code cave
 * nothing (three words each outside it, none here).
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import { codeSegment, findUnique, jumpTarget, maskImmediates, type Segment } from "./mips.js";
import { BREAK_SIGNATURE } from "./perks-tools-pouch.js";

const masked = (words: readonly number[]) => words.map(maskImmediates);

/**
 * The use-at-spot function (EU 0x09AA6D70), every immediate masked: its
 * prologue, the save load, the button in `$16`, the hunter's area byte
 * check and the point-kind switch.
 */
export const USE_AT_SPOT_SIGNATURE = masked([
  0x27bdffb0, 0xafbf001c, 0xafb20018, 0xafb10014, 0xafb00010, 0x3c03089d, 0x8c63c438, 0x00a08021,
  0x948501e6, 0x90630028, 0x00a31826, 0x2c630001, 0x10600000,
]);
/** Its `pouch_slot` calls: the mine test and set, then the bug test and set. */
const POUCH_CALLS = [0x148, 0x3c4, 0x440, 0x4bc] as const;

/**
 * The break's consume, every immediate masked: `lhu $5, 0x694($s2);
 * move $4, $s2; addiu $6, -1; jal tool_use; move $7, $0`. Two places have
 * it (the gather point's and the item bar's), so it's found by its break
 * roll (the Field Pouch's signature) and the offset from it.
 */
export const BREAK_CONSUME_SIGNATURE = masked([
  0x96450694, 0x02402021, 0x2406ffff, 0x0c000000, 0x00003821,
]);
/** Its `jal` in `BREAK_CONSUME_SIGNATURE`, in words from its start. */
const CONSUME_CALL = 3;
/** The consume's distance from the break roll (EU 0x09AA1100 -> 0x09AA1218). */
const CONSUME_FROM_ROLL = 0x118;

const word = (buf: Buffer, at: number) => buf.readUInt32LE(at);

export interface Kits {
  calls: HookCall[];
  externs: Record<string, number>;
}

/** The kits' calls and externs, or why they can't be found. */
export function prepareKits(vanillaEboot: Buffer, gameTask: LoadedOverlay): Kits | string {
  const mismatch = "this game's gathering point code doesn't match";
  const { reader, loadBase } = gameTask.ovl;
  const game = reader.buf;
  const [spot] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [USE_AT_SPOT_SIGNATURE],
    maskImmediates,
  );
  if (spot == null) return mismatch;
  const at = spot - loadBase;
  for (const offset of POUCH_CALLS) {
    const w = word(game, at + offset);
    if (w >>> 26 !== 0x03) return mismatch;
  }
  const pouch = jumpTarget(word(game, at + POUCH_CALLS[0]!), spot + POUCH_CALLS[0]!);
  for (const offset of POUCH_CALLS) {
    if (jumpTarget(word(game, at + offset), spot + offset) !== pouch) return mismatch;
  }

  // The pouch's offset in the save, from pouch_slot's own `lui`/`ori`.
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  if (pouch < segment.vaddr || pouch + 0x20 > segment.vaddr + segment.size) return mismatch;
  const slotAt = segment.offset + (pouch - segment.vaddr);
  const hi = word(vanillaEboot, slotAt + 0x14);
  const lo = word(vanillaEboot, slotAt + 0x1c);
  if (hi >>> 26 !== 0x0f || lo >>> 26 !== 0x0d || ((lo >>> 21) & 31) !== 1) return mismatch;
  const pouchOffset = ((hi & 0xffff) << 16) | (lo & 0xffff);

  const [roll] = findUnique(
    game,
    { offset: 0, vaddr: loadBase, size: game.length },
    [BREAK_SIGNATURE],
    maskImmediates,
  );
  if (roll == null) return "this game's pickaxe and bug net break code doesn't match";
  const consumeCall = roll + CONSUME_FROM_ROLL;
  const consumeAt = consumeCall - loadBase;
  for (let k = 0; k < BREAK_CONSUME_SIGNATURE.length; k++) {
    const at = consumeAt + (k - CONSUME_CALL) * 4;
    if (maskImmediates(word(game, at)) !== BREAK_CONSUME_SIGNATURE[k]) return mismatch;
  }

  const calls: HookCall[] = [];
  for (const offset of POUCH_CALLS) {
    calls.push({ call: spot + offset, target: pouch, overlay: gameTask });
  }
  calls.push({
    call: consumeCall,
    target: jumpTarget(word(game, consumeAt), consumeCall),
    overlay: gameTask,
  });

  return {
    calls,
    externs: { rf_perks_kits: 1, rf_perks_kits_pouch: pouchOffset },
  };
}
