/**
 * Guild perks, the Field Pouch's corner: bigger stacks and paint that stays.
 * The blob code is `blob/perks-tools-pouch.c`; this finds the two things it
 * needs on each disc.
 *
 * What the game does (EU and JP (FUC); EU addresses):
 *
 * - Items are 24-byte records in the EBOOT's table (EU 0x0899D198, FUC
 *   0x0899A238); the byte at `+3` is the carry limit (Potion 10, Whetstone
 *   20, a Pitfall Trap 1). About forty readers across the EBOOT and
 *   `game_task`, `game_sub` and `lobby_task` read it wherever an item is
 *   taken, stored or shown, so the blob writes the byte in RAM. It puts
 *   back the disc's own limits (`rf_perks_tools_pouch_limits`, read here
 *   from the EBOOT the disc gets, so randomfu's carry limits count): the
 *   table in RAM keeps the raised ones when a save load reloads the blob.
 * - A Paintball hit sets a monster's paint flag (`+0x3D0`) and timer
 *   (`+0x3D2`, 18000 frames). Its update counts the timer down once a frame
 *   and clears the flag at 0. The overlay's countdown is
 *   `lbu a1,0x3d0(a0); li v1,0xff; beq a1,v1,out; ...; addiu v1,v1,-1;
 *   sh v1,0x3d2(a0); out: jr ra` (EU 0x09AC7568, FUC 0x09AC2838), inlined in
 *   one function (EU 0x09AC7450, FUC 0x09AC2720) that the monster manager
 *   calls once a frame with the monster in `$a0` (EU 0x09AC5A1C, FUC
 *   0x09AC0CEC). Hook 8 takes that call.
 */
import type { LoadedOverlay } from "../game/load.js";
import type { HookCall } from "./game-hooks.js";
import {
  codeSegment,
  findUnique,
  functionStart,
  hiLo,
  jalsTo,
  jumpTarget,
  maskImmediates,
  word,
} from "./mips.js";

/**
 * A reader of the item table: `lui; addiu` its address, then `addu` an item's
 * record into it (EU 0x0881920C), immediates masked. Its `lui`/`addiu` pair
 * is the table's address on each disc.
 */
export const ITEM_TABLE_SIGNATURE = [
  0x00521021, 0x000218c0, 0x3c020000, 0x24420000, 0x00438021, 0x26620000, 0x30460000, 0x26820000,
];

/**
 * The paint countdown, exactly (EU 0x09AC7568, FUC 0x09AC2838):
 * `lbu a1,0x3d0(a0); li v1,0xff; beq a1,v1,out; nop; beqz a1,out; nop;
 * lh v1,0x3d2(a0); beqzl v1,out; sb zero,0x3d0(a0); addiu v1,v1,-1;
 * sh v1,0x3d2(a0); out: jr ra`.
 */
export const PAINT_COUNTDOWN = [
  0x908503d0, 0x240300ff, 0x10a30008, 0x00000000, 0x10a00006, 0x00000000, 0x848303d2, 0x50600003,
  0xa08003d0, 0x2463ffff, 0xa48303d2, 0x03e00008,
];

/**
 * The break roll's RNG call, from its argument set-up (EU 0x09AA1100, FUC
 * 0x09A9C400): `lui/lw` the RNG object, `jal rng`, `li $a1, 1`, then
 * `andi $3, $v0, 0xffff; andi $2, $17, 0xffff; div; mfhi; slt $1, $16, $2;
 * bnezl` (the success exit). `$17` is the tool's break denominator and `$16`
 * the bad-luck flag. The hook takes its `jal`.
 */
export const BREAK_SIGNATURE = [
  0x3c020000, 0x8c440000, 0x0c000000, 0x24050000, 0x30430000, 0x32220000, 0x0062001a, 0x00001010,
  0x0202082a, 0x54200000,
];
/** The `jal` in `BREAK_SIGNATURE`, in words from its start. */
const BREAK_CALL = 2;

/**
 * The items the stack perks raise, in the order of `stacks` in
 * `blob/perks-tools-pouch.c` (a test checks they agree).
 */
export const STACK_ITEMS: readonly number[] = [
  7, 8, 11, 153, 58, 59, 60, 61, 62, 84, 85, 86, 87, 92, 78, 79, 868, 144, 145, 146, 148, 149, 150,
  1225, 1226, 21, 22, 15, 16, 18, 19, 31, 37,
];
/** A record of the item table, and its carry limit's byte. */
const ITEM_RECORD = 24;
const ITEM_CARRY = 3;

/**
 * The carry limit of each of `STACK_ITEMS` in `discEboot`, whose item table
 * is at `table` as in the game's EBOOT (laid out as `segment`), or why not.
 */
export function discLimits(
  discEboot: Buffer,
  segment: { offset: number; vaddr: number; size: number },
  table: number,
): Buffer | string {
  const disc = codeSegment(discEboot);
  if (!disc || disc.vaddr !== segment.vaddr || disc.offset !== segment.offset)
    return "the disc's EBOOT isn't laid out as the game's";
  const last = table + Math.max(...STACK_ITEMS) * ITEM_RECORD + ITEM_CARRY;
  if (table < segment.vaddr || last >= segment.vaddr + Math.min(segment.size, disc.size))
    return "this EBOOT's item table isn't where it's expected";
  const at = (item: number) =>
    segment.offset + (table - segment.vaddr) + item * ITEM_RECORD + ITEM_CARRY;
  return Buffer.from(STACK_ITEMS.map((item) => discEboot.readUInt8(at(item))));
}

/** The track's externs on a disc without its code: the blob has the track either way. */
export const TOOLS_POUCH_OFF: Record<string, number> = {
  rf_perks_tools_pouch: 0,
  rf_item_table: 0,
};

export interface ToolsPouch {
  externs: Record<string, number>;
  /** Its call of hook 8: the monster update's paint countdown. */
  calls: HookCall[];
  /** `rf_perks_tools_pouch_limits`: the disc's carry limit of each of `STACK_ITEMS`. */
  data: Record<string, Buffer>;
  /** Why the stacks aren't in when the disc's limits can't be read; paint and the tools still are. */
  note?: string;
}

/**
 * The item table and the paint update call, or why they can't be found.
 * `discEboot` is the EBOOT as the disc gets it (randomfu may have changed
 * carry limits), where the limits the perks raise are read.
 */
export function prepareToolsPouch(
  vanillaEboot: Buffer,
  gameTask: LoadedOverlay,
  discEboot: Buffer = vanillaEboot,
): ToolsPouch | string {
  const segment = codeSegment(vanillaEboot);
  if (!segment) return "the EBOOT isn't an ELF";
  const [reader] = findUnique(vanillaEboot, segment, [ITEM_TABLE_SIGNATURE], maskImmediates);
  if (reader == null) return "this EBOOT's item table isn't where it's expected";
  const at = segment.offset + (reader - segment.vaddr);
  const table = hiLo(word(vanillaEboot, at + 8), word(vanillaEboot, at + 12));
  // Without the disc's limits only the stacks stay out: the blob checks for them.
  const limits = discLimits(discEboot, segment, table);

  const { reader: ovl, loadBase: base } = gameTask.ovl;
  const code = ovl.buf;
  const task = { offset: 0, vaddr: base, size: code.length };
  const [countdown] = findUnique(code, task, [PAINT_COUNTDOWN], (w) => w >>> 0);
  if (countdown == null) return "this game's paint countdown doesn't match";
  const update = functionStart(code, task, countdown, 0x1000);
  if (update == null) return "this game's paint countdown doesn't match";
  const calls = jalsTo(code, task, update);
  if (calls.length !== 1) return "this game's monster update calls don't match";
  const call = calls[0]!;
  // The call's delay slot puts the monster ($16) in $a0, as the pointer the countdown uses.
  if (word(code, call - base + 4) !== 0x02002021)
    return "this game's monster update calls don't match";

  const [roll] = findUnique(code, task, [BREAK_SIGNATURE], maskImmediates);
  if (roll == null) return "this game's pickaxe and bug net code doesn't match";
  const rollCall = roll + BREAK_CALL * 4;
  const atRoll = rollCall - base;
  if (word(code, atRoll) >>> 26 !== 0x03)
    return "this game's pickaxe and bug net code doesn't match";
  const rng = jumpTarget(word(code, atRoll), rollCall);
  if (rng < segment.vaddr || rng + 4 > segment.vaddr + segment.size) {
    return "this game's pickaxe and bug net code doesn't match";
  }

  return {
    externs: { rf_item_table: table, rf_perks_tools_pouch: 1 },
    data: typeof limits === "string" ? {} : { rf_perks_tools_pouch_limits: limits },
    ...(typeof limits === "string" && {
      note: `The Field Pouch's bigger stacks aren't in: ${limits}.`,
    }),
    // Paint's update call first, then the break roll's RNG: `perks-tools-pouch.c` knows them by
    // the site and the site + 1.
    calls: [
      { call, target: update, overlay: gameTask },
      { call: rollCall, target: rng, overlay: gameTask },
    ],
  };
}
