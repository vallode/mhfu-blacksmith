/**
 * The Felyne Comrades, from data/comrades.json (read from the disc by
 * mhfu-extract; its `tables/comrades.ts` says where the game keeps each
 * table and how it uses it):
 *
 * - 36 Comrade Skills, each with a cost in Comrade Points and the ways it
 *   unlocks: from the start, at a Comrade level or Fondness, with a
 *   downloadable gift, or by slaying or capturing one of some monsters on a
 *   quest with the Comrade along.
 * - 20 levels: the experience to the next and the level's attack, defence
 *   and health.
 * - The Comrade Board's six training regimens: the outcomes one rolls for
 *   each Active Comrade after a quest.
 * - 16 temperaments and the attack preference each gives.
 *
 * The bundle (public/data/comrades.json) is the file in its named view, with
 * the hunted monsters' names and pages. Text is English.
 */

export type SkillUnlock =
  | { kind: "start" }
  | { kind: "level"; level: number }
  | { kind: "fondness"; fondness: number }
  | { kind: "gift" }
  | { kind: "monster"; monsters: number[] };

export interface TrainingOutcome {
  /** Percent. */
  chance: number;
  attack: number;
  defense: number;
  xp: number;
  fondness: number;
  points: number;
}

/** data/comrades.json as `readData` gives it. */
export interface ComradesFile {
  skills: {
    id: number;
    name: string;
    description: string;
    cost: number;
    menu: number;
    unlock: SkillUnlock[];
  }[];
  levels: { level: number; next_xp: number; attack: number; defense: number; health: number }[];
  training: {
    id: number;
    name: string;
    description: string;
    outcomes: TrainingOutcome[];
    capped_outcomes?: TrainingOutcome[];
  }[];
  temperaments: { id: number; name: string; attack_pref: number }[];
  attack_prefs: { id: number; name: string }[];
}

export interface ComradeSkill {
  id: number;
  name: string;
  description: string;
  cost: number;
  unlock: SkillUnlock[];
}

export interface ComradeTraining {
  /** The save's regimen number: 0 Rest … 5 Meditation. */
  id: number;
  name: string;
  description: string;
  outcomes: TrainingOutcome[];
  /** Forms: what it rolls once training has added `TRAINING_CAP`. */
  cappedOutcomes?: TrainingOutcome[];
}

export interface ComradesBundle {
  /** In the Comrade Board's order. */
  skills: ComradeSkill[];
  levels: ComradesFile["levels"];
  /** In the Comrade Board's order: Hand-to-Hand … Meditation, then Rest. */
  training: ComradeTraining[];
  temperaments: { id: number; name: string; attackPref: number }[];
  /** By attack preference number. */
  attackPrefs: string[];
  /** The monsters that unlock skills, by monster ID: name and page. */
  monsters: Record<number, { name: string; href?: string }>;
}

export function encodeComrades(
  file: ComradesFile,
  monster: (id: number) => { name: string; href?: string } | undefined,
): { bundle: ComradesBundle; unresolved: number[] } {
  const unresolved = new Set<number>();
  const monsters: ComradesBundle["monsters"] = {};
  for (const s of file.skills) {
    for (const u of s.unlock) {
      if (u.kind !== "monster") continue;
      for (const id of u.monsters) {
        if (id in monsters || unresolved.has(id)) continue;
        const m = monster(id);
        if (m) monsters[id] = m;
        else unresolved.add(id);
      }
    }
  }
  return {
    bundle: {
      skills: [...file.skills]
        .sort((a, b) => a.menu - b.menu)
        .map(({ id, name, description, cost, unlock }) => ({
          id,
          name,
          description,
          cost,
          unlock,
        })),
      levels: file.levels,
      // Rest (0) is last on the board.
      training: [...file.training.slice(1), file.training[0]!].map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        outcomes: t.outcomes,
        ...(t.capped_outcomes ? { cappedOutcomes: t.capped_outcomes } : {}),
      })),
      temperaments: file.temperaments.map((t) => ({
        id: t.id,
        name: t.name,
        attackPref: t.attack_pref,
      })),
      attackPrefs: file.attack_prefs.map((p) => p.name),
      monsters,
    },
    unresolved: [...unresolved],
  };
}

/** Fondness tops out here (`0x1B58` in the training and status code). */
export const MAX_FONDNESS = 7000;

/**
 * What the status screen adds to a Comrade's level and trained attack and
 * defence (EBOOT `0x08857E74` and `0x08858004`): full Fondness, some of its
 * skills (by number) and the hunter's own Comrade Attack Up and Comrade
 * Defense Up armor skills.
 */
export const STAT_BONUSES = {
  attack: { fondness: 20, skills: { 22: 20, 29: 30, 32: 50 }, hunter: 40 },
  defense: { fondness: 20, skills: { 23: 30, 32: 50 }, hunter: 60 },
} as const satisfies Record<
  "attack" | "defense",
  { fondness: number; skills: Partial<Record<number, number>>; hunter: number }
>;

/** What a skill adds to a Comrade's attack and defence, if anything. */
export function skillBonuses(skill: number): { stat: "attack" | "defense"; amount: number }[] {
  return (["attack", "defense"] as const).flatMap((stat) => {
    const amount = (STAT_BONUSES[stat].skills as Partial<Record<number, number>>)[skill];
    return amount ? [{ stat, amount }] : [];
  });
}

/** Training gains, in the order the card lists them. */
export const GAINS = ["xp", "attack", "defense", "fondness", "points"] as const;

/**
 * A regimen's outcomes with those that gain the same summed: the game's
 * lists can hold two rows alike (Dumbbells' and Sit-Ups' first two).
 */
export function mergeOutcomes(outcomes: TrainingOutcome[]): TrainingOutcome[] {
  const out: TrainingOutcome[] = [];
  for (const o of outcomes) {
    const same = out.find((m) => GAINS.every((g) => m[g] === o[g]));
    if (same) same.chance += o.chance;
    else out.push({ ...o });
  }
  return out;
}
