/**
 * Code signatures that several patches look for in the EBOOT, kept here so
 * they're written once. A null word is a `jal` or `j`, any target.
 */

/**
 * The text getter's groups 0 and 1: a stub each, `move $a2, $a1; j text;
 * li $a1, group` (`move $a1, $zero` for 0), so `name(_, id)` is the stub's
 * address. weapon-tree.ts reads groups 1, 3 and 5 on from them.
 */
export const TEXT_GROUPS = [0x00a03021, null, 0x00002821, 0x00a03021, null, 0x24050001] as const;

/** The Item Box menu's cursor move, `addiu $a1, $s2, 0x36; jal nav; li $a3, 6`: six rows. */
export const CURSOR_WORDS = [0x26450036, null, 0x24070006] as const;
