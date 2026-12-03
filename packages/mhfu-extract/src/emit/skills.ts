/**
 * `data/mhfu/skills.json`'s trees from the disc: each tree's name, and the skills
 * it activates with the fewest points (either way from zero) that give each.
 * `build-data`'s `skills` target writes them.
 */
import type { MessageTable } from "../strings/messages.js";
import { discName, SKILL_ACTIVATION_NAMES, SKILL_TREE_NAMES } from "../strings/skill-item-names.js";
import { SKILL_THRESHOLDS, SkillTableError, type SkillTableRow } from "../tables/skills.js";

export interface EmittedSkill {
  name: string;
  points: number;
}

export interface EmittedSkillTree {
  id: number;
  tree: string;
  /** Highest points first, as `data/mhfu/skills.json` lists them. */
  skills: EmittedSkill[];
}

/**
 * Torso Up, which the activation table has no row for: the code handles its
 * tree itself (it repeats the chest piece's points), and no activation names
 * it, so its skill takes the tree's name at 10 points.
 */
export const TORSO_UP = { id: 1, points: 10 };

/** The row's activations at the points each starts at, going out from zero. */
export function skillThresholds(row: SkillTableRow): { activation: number; points: number }[] {
  const out: { activation: number; points: number }[] = [];
  for (const sign of [1, -1]) {
    const side = SKILL_THRESHOLDS.map((points, i) => ({ points, activation: row.activations[i]! }))
      .filter((t) => Math.sign(t.points) === sign)
      .sort((a, b) => Math.abs(a.points) - Math.abs(b.points));
    let previous = 0;
    for (const t of side) {
      if (t.activation !== 0 && t.activation !== previous) out.push(t);
      previous = t.activation;
    }
  }
  return out.sort((a, b) => b.points - a.points);
}

/** Every skill tree, in tree order; `names` is message file 19's table 0. */
export function emitSkills(
  rows: readonly SkillTableRow[],
  names: MessageTable,
): EmittedSkillTree[] {
  const name = (index: number): string => {
    const found = discName(names, index);
    if (found === null) throw new SkillTableError(`message ${index} names no skill`);
    return found;
  };
  const torso = name(SKILL_TREE_NAMES + TORSO_UP.id);
  return [
    { id: TORSO_UP.id, tree: torso, skills: [{ name: torso, points: TORSO_UP.points }] },
    ...rows.map((row) => ({
      id: row.tree,
      tree: name(SKILL_TREE_NAMES + row.tree),
      skills: skillThresholds(row).map((t) => ({
        name: name(SKILL_ACTIVATION_NAMES + t.activation),
        points: t.points,
      })),
    })),
  ];
}
