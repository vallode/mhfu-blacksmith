/**
 * The EBOOT's skill activation table (EU 0x089B7B60; the same data on JP): a
 * 7-byte row per skill tree, in tree order from Paralysis (2) to Auto-Reload
 * (99), ending in 0xFF: the tree, then the activation it gives at −20, −15,
 * −10, +10, +15 and +20 points or more (0 for none). The thresholds are the
 * code's. Found by its first two rows, so it needs no per-region address.
 */

/** The points of a row's six activation columns. */
export const SKILL_THRESHOLDS = [-20, -15, -10, 10, 15, 20] as const;

const ROW_SIZE = 1 + SKILL_THRESHOLDS.length;
const ROW_END = 0xff;
/** Paralysis's and Sleep's rows. */
const TABLE_START = Buffer.from([2, 3, 3, 3, 1, 2, 2, 3, 6, 6, 6, 4, 5, 5]);

export interface SkillTableRow {
  /** `SkillID`. */
  tree: number;
  /** Activation IDs, one per `SKILL_THRESHOLDS`; 0 for none. */
  activations: number[];
}

export class SkillTableError extends Error {}

/** Every row of the table; throws `SkillTableError` if the EBOOT doesn't have it once. */
export function readSkillTable(eboot: Buffer): SkillTableRow[] {
  const at = eboot.indexOf(TABLE_START);
  if (at < 0 || eboot.indexOf(TABLE_START, at + 1) >= 0)
    throw new SkillTableError("the skill activation table isn't in the EBOOT once");
  const rows: SkillTableRow[] = [];
  let o = at;
  for (; o + ROW_SIZE <= eboot.length && eboot[o] !== ROW_END; o += ROW_SIZE) {
    const tree = eboot[o]!;
    if (rows.length > 0 && tree <= rows[rows.length - 1]!.tree)
      throw new SkillTableError(`the skill activation table's tree ${tree} is out of order`);
    rows.push({ tree, activations: [...eboot.subarray(o + 1, o + ROW_SIZE)] });
  }
  if (eboot[o] !== ROW_END) throw new SkillTableError("the skill activation table has no end");
  return rows;
}
