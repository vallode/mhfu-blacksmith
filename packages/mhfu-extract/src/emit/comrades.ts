/**
 * Maps the Felyne Comrades' tables (`tables/comrades.ts`) and text
 * (`strings/comrades.ts`) onto `data/comrades.json` (schema:
 * `data/schemas/comrades.schema.json`), in its named view: names inline, as
 * `@mhfu/game-data`'s `hydrate` gives them back.
 */
import type { ComradeTables, SkillUnlock, TrainingOutcome } from "../tables/comrades.js";
import { TRAININGS } from "../tables/comrades.js";
import type { ComradeText } from "../strings/comrades.js";

/** What a level-1 Comrade's row adds to: the stats are `base + row`. */
export const BASE_STATS = { attack: 10, defense: 10, health: 100 } as const;

export interface EmittedComrades {
  skills: {
    id: number;
    name: string;
    description: string;
    cost: number;
    /** Its place on the Comrade Board's list, 0-35. */
    menu: number;
    unlock: SkillUnlock[];
  }[];
  levels: {
    level: number;
    /** Experience (as the Comrade's total) to reach the next level; 0 at the last. */
    next_xp: number;
    attack: number;
    defense: number;
    health: number;
  }[];
  training: {
    /** The save's regimen number: 0 Rest, 1 Hand-to-Hand, 2 Dumbbells, 3 Sit-Ups, 4 Forms, 5 Meditation. */
    id: number;
    name: string;
    description: string;
    outcomes: TrainingOutcome[];
    /** Forms only: its outcomes once training has added the most it can. */
    capped_outcomes?: TrainingOutcome[];
  }[];
  temperaments: { id: number; name: string; attack_pref: number }[];
  attack_prefs: { id: number; name: string }[];
}

export function emitComrades(tables: ComradeTables, text: ComradeText): EmittedComrades {
  return {
    skills: text.skills.map((name, id) => ({
      id,
      name,
      description: text.skillDescriptions[id]!,
      cost: tables.costs[id]!,
      menu: tables.menuOrder.indexOf(id),
      unlock: tables.unlocks[id]!,
    })),
    levels: tables.levels.map((l, i) => ({
      level: i + 1,
      next_xp: l.xp,
      attack: BASE_STATS.attack + l.attack,
      defense: BASE_STATS.defense + l.defense,
      health: BASE_STATS.health + l.health,
    })),
    training: TRAININGS.map((key, id) => ({
      id,
      name: text.trainings[id]!,
      description: text.trainingDescriptions[id]!,
      outcomes: tables.training[id]!,
      ...(key === "forms" ? { capped_outcomes: tables.formsCapped } : {}),
    })),
    temperaments: text.temperaments.map((name, id) => ({
      id,
      name,
      attack_pref: tables.attackPrefs[id]!,
    })),
    attack_prefs: text.attackPrefs.map((name, id) => ({ id, name })),
  };
}
