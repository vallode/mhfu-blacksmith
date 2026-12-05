/**
 * The endless hunts' reward screen past 32 kinds of item: the game's own
 * screen, its cells smaller. The rewards box (save +0x390) holds 32, so the
 * blob keeps the merged pile (up to 91 kinds) and draws it with a copy of the
 * game's `reward_grid` (EU 0x0882545C) built here from the disc's own words:
 * 13 x 7 cells of 16 px from (228, 40), 18 x 17 apart, with the name and
 * price lines 17 px lower and the window as much taller. Up to 32 kinds the
 * game's grid shows them as it is.
 *
 * What the copy changes, at offsets from the function's start (the same on
 * EU, US, JP and FUC; each word is checked before it's changed):
 *
 * - The layout's numbers: the grid's corner, rows and columns, the window's
 *   height, cell and icon sizes, the steps between cells, the cursor frame's
 *   size and the multiplies that place it (x * 28 becomes x * 18, y * 24
 *   y * 17), and the y of the three lines under the grid.
 * - Where the cells' items are read: `*save + 0x390 + k * 4` becomes the
 *   blob's pile, which it writes into the copy when it loads (`PILE_*`).
 * - Three calls the blob points at its own: the count of what's left and its
 *   sell value (they read the rewards box) and the call between the cells and
 *   the icons, where reward screen categories tint the cells (`CALL_*`).
 *
 * Its callers in `reward_draw` are hooked (hook 8): the blob calls the copy
 * when the pile has more than 32 kinds. So is the draw's "Time left" window,
 * which the blob leaves out for the endless hunts, whose rewards have no time
 * limit.
 */
import type { LoaderCall } from "../mods.js";
import { findRewardGrid } from "./reward-colors.js";
import { REWARD_DRAW_SIGNATURE, REWARD_UPDATE_SIGNATURE } from "./send-all.js";
import { findUnique, hiLo, jumpTarget, maskImmediates, type Segment } from "./mips.js";

/** The function's size: up to its `jr $ra` and delay slot. */
export const GRID_BYTES = 0x680;
const JR_RA = 0x03e00008;

/** Words changed for the 13 x 7 layout: offset, the disc's word, the copy's. */
const LAYOUT: readonly [number, number, number][] = [
  [0x060, 0x240200e8, 0x240200e4], // li $v0, 232 -> 228: x0
  [0x068, 0x2402002c, 0x24020028], // li $v0, 44 -> 40: y0
  [0x070, 0x24020004, 0x24020007], // li $v0, 4 -> 7: rows
  [0x074, 0x24140008, 0x2414000d], // li $s4, 8 -> 13: columns
  [0x0f4, 0x240800b0, 0x240800c1], // li $t0, 176 -> 193: the window's height
  [0x200, 0x24070016, 0x24070010], // li $a3, 22 -> 16: the black cells
  [0x224, 0x2622001c, 0x26220012], // addiu $v0, $s1, 28 -> 18
  [0x234, 0x26c20018, 0x26c20011], // addiu $v0, $s6, 24 -> 17
  [0x2e8, 0x24070016, 0x24070010], // li $a3, 22 -> 16: the icons
  [0x308, 0x2642001c, 0x26420012], // addiu $v0, $s2, 28 -> 18
  [0x32c, 0x27c20018, 0x27c20011], // addiu $v0, $fp, 24 -> 17
  [0x378, 0x2407001a, 0x24070014], // li $a3, 26 -> 20: the cursor frame
  [0x3bc, 0x004c1023, 0x004c1021], // subu -> addu: x * 7 -> x * 9 ...
  [0x3c0, 0x00021080, 0x00021040], // sll 2 -> sll 1: ... * 2 = 18
  [0x3d4, 0x00061040, 0x00061100], // sll 1 -> sll 4: y * 16 ...
  [0x3dc, 0x000210c0, 0x00021000], // sll 3 -> sll 0: ... + y = 17
  [0x488, 0x240500a4, 0x240500b5], // li $a1, 164 -> 181: the price
  [0x580, 0x24050094, 0x240500a5], // li $a1, 148 -> 165: the name
  [0x5dc, 0x240500b4, 0x240500c5], // li $a1, 180 -> 197
  [0x634, 0x240500a4, 0x240500b5], // li $a1, 164 -> 181: what's left's value
];

/** The icons' item read (`lui`, `lw` of the save pointer): becomes `lui`/`addiu` of the pile - 0x390. */
const PILE_ICONS = 0x27c;
/** The cursor's item: the save pointer stays in $a0 (two calls take it), the item comes from the pile. */
const PILE_CURSOR = 0x3f0;
const CURSOR_WORDS = [
  0x87a2005e, // lh $v0, 94($sp): the cursor
  0x00401021, // move $v0, $v0
  0x00021880, // sll $v1, $v0, 2
  0x3c020000, // lui $v0, hi(save pointer)
  0x8c440000, // lw $a0, lo(save pointer)($v0)
  0x00831021, // addu $v0, $a0, $v1
  0x94530390, // lhu $s3, 0x390($v0)
  0x16600000, // bnez $s3, ...
  0x24510390, // addiu $s1, $v0, 0x390
];
/** The copy's words there; the blob fills in the pile's address (`lui` +0x10, `lhu` +0x18, `addiu` +0x20). */
const cursorCopy = (lui: number, lw: number, bnez: number) => [
  0x87a2005e, // lh $v0, 94($sp)
  0x00021880, // sll $v1, $v0, 2
  lui, // lui $v0, hi(save pointer)
  lw, // lw $a0, lo(save pointer)($v0)
  0x3c020000, // lui $v0, hi(pile)
  0x00431021, // addu $v0, $v0, $v1
  0x94530000, // lhu $s3, lo(pile)($v0)
  bnez,
  0x24510000, // addiu $s1, $v0, lo(pile)
];
/** Calls the blob points at its own: how much is left, between the cells and icons, the sell value. */
const CALL_LEFT = 0x0ac;
const CALL_ICONS = 0x248;
const CALL_VALUE = 0x608;
/** The item table's sell price (`lui`, `addiu` of item 0's), 24 bytes an item. */
const PRICE_LUI = 0x450;

/** The draw's "Time left" window: its `jal`, after the time's `lw` (`+0x1214`). */
const DRAW_TIME = { load: 0x54c, call: 0x588 } as const;
const LOAD_TIME = 0x8e261214;
/** The update's payout (state 5): `jal value` ... `move $a1, $v0`, `lui`, `jal add_zenny`. */
const UPDATE_SPAN = 0xe00;

export interface EndlessGrid {
  /** The copy, the blob's to finish. */
  code: Buffer;
  externs: Record<string, number>;
  calls: LoaderCall[];
}

/** The copy of the reward grid and what the blob needs around it, or why it can't be made. */
export function prepareEndlessGrid(vanillaEboot: Buffer, segment: Segment): EndlessGrid | string {
  const [draw, update] = findUnique(
    vanillaEboot,
    segment,
    [REWARD_DRAW_SIGNATURE, REWARD_UPDATE_SIGNATURE],
    maskImmediates,
  );
  if (draw == null || update == null) return "this EBOOT's reward screen doesn't match";
  const found = findRewardGrid(vanillaEboot, segment, draw);
  if (typeof found === "string") return found;
  const { grid } = found;
  const inSegment = (vaddr: number) =>
    vaddr >= segment.vaddr && vaddr + 4 <= segment.vaddr + segment.size;
  if (!inSegment(grid + GRID_BYTES - 4) || !inSegment(update + UPDATE_SPAN)) {
    return "this EBOOT's reward grid doesn't match";
  }
  const at = (vaddr: number) => vanillaEboot.readUInt32LE(segment.offset + (vaddr - segment.vaddr));
  const words = Array.from({ length: GRID_BYTES / 4 }, (_, k) => at(grid + k * 4));
  const word = (offset: number) => words[offset / 4]!;
  const isJal = (w: number) => w >>> 26 === 0x03;
  const target = (offset: number) => jumpTarget(word(offset), grid + offset);

  if (word(GRID_BYTES - 8) !== JR_RA || words.some((w) => w >>> 26 === 0x02)) {
    return "this EBOOT's reward grid doesn't end where Whetstone expects";
  }
  if (!LAYOUT.every(([offset, from]) => word(offset) === from)) {
    return "this EBOOT's reward grid layout doesn't match";
  }
  const cursor = CURSOR_WORDS.map((_, k) => word(PILE_CURSOR + k * 4));
  if (
    !CURSOR_WORDS.every((w, k) => maskImmediates(cursor[k]!) === maskImmediates(w)) ||
    cursor[6] !== CURSOR_WORDS[6] ||
    cursor[8] !== CURSOR_WORDS[8] ||
    maskImmediates(word(PILE_ICONS)) !== 0x3c020000 ||
    maskImmediates(word(PILE_ICONS + 4)) !== 0x8c420000 ||
    ![CALL_LEFT, CALL_ICONS, CALL_VALUE].every((offset) => isJal(word(offset))) ||
    maskImmediates(word(PRICE_LUI)) !== 0x3c020000 ||
    maskImmediates(word(PRICE_LUI + 4)) !== 0x24420000
  ) {
    return "this EBOOT's reward grid doesn't read its items where Whetstone expects";
  }
  const value = target(CALL_VALUE);

  // The payout: the update's first `jal value; ...; move $a1, $v0; lui; jal add_zenny`.
  let addZenny: number | null = null;
  for (let pc = update; pc < update + UPDATE_SPAN && addZenny === null; pc += 4) {
    if (!isJal(at(pc)) || jumpTarget(at(pc), pc) !== value) continue;
    if (at(pc + 8) !== 0x00402821 || !isJal(at(pc + 16))) continue;
    addZenny = jumpTarget(at(pc + 16), pc + 16);
  }
  if (addZenny === null) return "this EBOOT's reward payout doesn't match";
  const timeCall = draw + DRAW_TIME.call;
  if (at(draw + DRAW_TIME.load) !== LOAD_TIME || !isJal(at(timeCall))) {
    return "this EBOOT's reward screen clock doesn't match";
  }

  const copy = [...words];
  for (const [offset, , to] of LAYOUT) copy[offset / 4] = to;
  copy[PILE_ICONS / 4] = 0x3c020000; // lui $v0, hi(pile - 0x390)
  copy[PILE_ICONS / 4 + 1] = 0x24420000; // addiu $v0, $v0, lo(pile - 0x390)
  cursorCopy(cursor[3]!, cursor[4]!, cursor[7]!).forEach((w, k) => {
    copy[PILE_CURSOR / 4 + k] = w;
  });
  const code = Buffer.alloc(GRID_BYTES);
  copy.forEach((w, k) => code.writeUInt32LE(w >>> 0, k * 4));

  return {
    code,
    externs: {
      rf_endless_grid_fn: grid,
      rf_endless_icons: target(CALL_ICONS),
      rf_endless_prices: hiLo(word(PRICE_LUI), word(PRICE_LUI + 4)),
      rf_endless_add_zenny: addZenny,
    },
    calls: [
      ...found.calls.map((call) => ({ call, target: grid })),
      { call: timeCall, target: jumpTarget(at(timeCall), timeCall), site: "rf_endless_time_site" },
    ],
  };
}
