/**
 * Code signatures that several patches look for in the EBOOT, kept here so
 * they're written once. A null word is a `jal` or `j`, any target.
 */
import { findUnique, jumpTarget, op, segmentWordsOr0, type Segment } from "./mips.js";

/**
 * The text getter's groups 0 and 1: a stub each, `move $a2, $a1; j text;
 * li $a1, group` (`move $a1, $zero` for 0), so `name(_, id)` is the stub's
 * address. weapon-tree.ts reads groups 1, 3 and 5 on from them.
 */
export const TEXT_GROUPS = [0x00a03021, null, 0x00002821, 0x00a03021, null, 0x24050001] as const;

/**
 * Item names, `name(save, item)`: the text getter's group 1 stub (extern `rf_item_name`), found by
 * TEXT_GROUPS with both stubs jumping to the same getter; null if it can't be.
 */
export function findItemName(eboot: Buffer, segment: Segment): number | null {
  const [groups] = findUnique(eboot, segment, [TEXT_GROUPS.map((w) => w ?? 0x08000000)], (w) =>
    op(w) === 2 ? 0x08000000 : w,
  );
  if (groups == null) return null;
  const at = segmentWordsOr0(eboot, segment);
  return jumpTarget(at(groups + 4), groups + 4) === jumpTarget(at(groups + 16), groups + 16)
    ? groups + 12
    : null;
}

/** The Item Box menu's cursor move, `addiu $a1, $s2, 0x36; jal nav; li $a3, 6`: six rows. */
export const CURSOR_WORDS = [0x26450036, null, 0x24070006] as const;
