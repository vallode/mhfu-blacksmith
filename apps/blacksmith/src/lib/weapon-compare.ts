/**
 * Figures for comparing weapons side by side (/compare/): each weapon's stats
 * as numbers, which of the picks is best at each, and how far each is from
 * the baseline. Language-free: the page translates the ids.
 */
import { RECOIL_LEVELS, RELOAD_LEVELS } from "game-data/gunner";
import {
  ELEMENT_SHARPNESS_MULTIPLIERS,
  effectiveRaw,
  SHARPNESS_MULTIPLIERS,
} from "./motion-values";
import { NO_BUFFS, rolledAffinity, topSharpness } from "./damage-buffs";
import type { Weapon } from "./types";

/** The elements that deal damage; the rest of a weapon's attributes are statuses. */
const DAMAGING = new Set(["Fire", "Water", "Thunder", "Ice", "Dragon"]);

/** A colour per attribute, from the game's palettes. */
export const ELEMENT_COLOURS: Record<string, string> = {
  Fire: "var(--color-gem-red)",
  Water: "var(--color-gem-blue)",
  Thunder: "var(--color-gem-yellow)",
  Ice: "var(--color-gem-cyan)",
  Dragon: "var(--color-gem-slate)",
  Poison: "var(--color-note-p)",
  Paralysis: "var(--color-note-y)",
  Sleep: "var(--color-gem-green)",
};

export interface WeaponElementFigures {
  name: string;
  /** As the game shows it. */
  shown: number;
  /** Per hit at the top sharpness colour; null for a status. */
  hit: number | null;
}

export interface WeaponFigures {
  type: string;
  /** Bowguns and bows: no sharpness, and shots in place of motion values. */
  gunner: boolean;
  attack: number;
  affinity: number;
  slots: number;
  rarity: number;
  /** Highest sharpness colour, 0 red … 6 purple; -1 for gunners. */
  sharpness: number;
  sharpnessPlus: number;
  /** True attack × the top colour's multiplier × affinity's average (gunners: no sharpness). */
  effectiveRaw: number;
  effectiveRawPlus: number;
  elements: WeaponElementFigures[];
  defenseBonus: number | null;
  /** Bowguns: places in RELOAD_LEVELS (higher is faster) and RECOIL_LEVELS (higher is lighter). */
  reload: number | null;
  recoil: number | null;
  /** What it costs to make: the upgrade's price, or the forging's for a weapon made outright. */
  cost: number | null;
}

const GUNNERS = new Set(["light-bowgun", "heavy-bowgun", "bow"]);

const levelIn = (levels: readonly string[], value: string | null | undefined) => {
  const i = value ? levels.indexOf(value) : -1;
  return i < 0 ? null : i;
};

export function figures(w: Weapon): WeaponFigures {
  const affinity = Number.parseInt(w.affinity ?? "0", 10) || 0;
  const raw = w.raw_attack ?? 0;
  const sharpness = topSharpness(w.sharpness);
  const plus = Math.max(sharpness, topSharpness(w.sharpness_plus));
  const eff = (level: number) =>
    level < 0
      ? effectiveRaw(raw, 1, affinity)
      : effectiveRaw(raw, SHARPNESS_MULTIPLIERS[level]!, rolledAffinity(affinity, NO_BUFFS, level));
  const bonus = w.bonus ? Number.parseInt(w.bonus, 10) : NaN;
  return {
    type: w.type,
    gunner: GUNNERS.has(w.type),
    attack: w.attack ?? 0,
    affinity,
    slots: w.slots ?? 0,
    rarity: w.rarity ?? 0,
    sharpness,
    sharpnessPlus: plus,
    effectiveRaw: eff(sharpness),
    effectiveRawPlus: eff(plus),
    elements: (w.elements ?? []).map((e) => ({
      name: e.name,
      shown: e.attack,
      hit: DAMAGING.has(e.name)
        ? Math.trunc(e.attack / 10) *
          (sharpness < 0 ? 1 : ELEMENT_SHARPNESS_MULTIPLIERS[sharpness]!)
        : null,
    })),
    defenseBonus: Number.isNaN(bonus) ? null : bonus,
    reload: levelIn(RELOAD_LEVELS, w.reload),
    recoil: levelIn(RECOIL_LEVELS, w.recoil),
    cost: w.improve_cost ?? w.create_cost ?? null,
  };
}

/**
 * The rows that compare as numbers, in order. Each shows only when one of the
 * picks has it: a bowgun's reload, a sword's sharpness.
 */
export const COMPARE_ROWS = [
  "attack",
  "effectiveRaw",
  "effectiveRawPlus",
  "affinity",
  "element",
  "elementHit",
  "sharpness",
  "slots",
  "defenseBonus",
  "reload",
  "recoil",
  "rarity",
  "cost",
] as const;
export type CompareRow = (typeof COMPARE_ROWS)[number];

/**
 * Whether a row has anything to show for the picks: Sharpness +1 only when
 * it gives one of them a new colour (otherwise it repeats effective raw).
 */
export function rowShown(row: CompareRow, figs: WeaponFigures[]): boolean {
  if (row === "effectiveRawPlus") return figs.some((f) => f.sharpnessPlus > f.sharpness);
  return figs.some((f) => rowValue(f, row) !== null);
}

/**
 * Rows of steps rather than amounts: a difference shows as the game's stat
 * arrows, one per step, not a number.
 */
export const STEP_ROWS: ReadonlySet<CompareRow> = new Set([
  "sharpness",
  "slots",
  "reload",
  "recoil",
]);

/**
 * Rows with no better or worse: rarity, and cost, which is an upgrade's last
 * step for one weapon and a whole forging for another.
 */
const UNRANKED: ReadonlySet<CompareRow> = new Set(["rarity", "cost"]);

/** A row's number for a weapon, or null where it doesn't apply. */
export function rowValue(f: WeaponFigures, row: CompareRow): number | null {
  switch (row) {
    case "element":
      return f.elements[0]?.shown ?? null;
    case "elementHit":
      return f.elements[0]?.hit ?? null;
    case "sharpness":
      return f.sharpness < 0 ? null : f.sharpness;
    case "effectiveRawPlus":
      // The skill applies to every bar, even one it gives no new colour.
      return f.sharpness < 0 ? null : f.effectiveRawPlus;
    default:
      return f[row];
  }
}

/** Rounded as the page shows it: element per hit to a tenth, the rest whole. */
export const shownValue = (row: CompareRow, v: number) =>
  row === "elementHit" ? Math.round(v * 10) / 10 : Math.round(v);

/**
 * The best shown value of a row, or null when fewer than two weapons have it,
 * they all tie, or the row has no better or worse.
 */
export function bestOf(values: (number | null)[], row: CompareRow): number | null {
  if (UNRANKED.has(row)) return null;
  const set = values.filter((v): v is number => v !== null).map((v) => shownValue(row, v));
  if (set.length < 2 || set.every((v) => v === set[0])) return null;
  return Math.max(...set);
}

/**
 * Whether a row compares between two weapons. Attack as shown is scaled by
 * each weapon type's own multiplier, so it compares only within a type;
 * effective raw only between blademasters or between gunners (a shot's raw
 * isn't a swing's); an element only with the same element (Fire 300 isn't
 * 150 short of Thunder 450).
 */
export function comparable(row: CompareRow, a: WeaponFigures, b: WeaponFigures): boolean {
  switch (row) {
    case "attack":
      return a.type === b.type;
    case "effectiveRaw":
    case "effectiveRawPlus":
      return a.gunner === b.gunner;
    case "element":
    case "elementHit":
      return a.elements[0]?.name === b.elements[0]?.name;
    default:
      return true;
  }
}

/**
 * How a value differs from the baseline's, as the page shows them: the
 * difference and whether it is better. Null where either is missing, they
 * are equal, or the row has no better or worse.
 */
export function difference(
  row: CompareRow,
  value: number | null,
  base: number | null,
): { by: number; better: boolean } | null {
  if (value === null || base === null || UNRANKED.has(row)) return null;
  const by = Math.round((shownValue(row, value) - shownValue(row, base)) * 10) / 10;
  if (by === 0) return null;
  return { by, better: by > 0 };
}

/**
 * How many of the game's stat arrows a difference earns, 1 to 3 (4 for rows
 * of steps, one an arrow): for amounts, by how far it is from the baseline,
 * under a tenth one, under a quarter two, more three; affinity by tens of
 * points, since a 0% baseline has no proportion.
 */
export function arrowCount(row: CompareRow, by: number, base: number): number {
  const size = Math.abs(by);
  if (STEP_ROWS.has(row)) return Math.min(4, size);
  if (row === "affinity") return Math.min(3, Math.ceil(size / 10));
  const share = size / Math.max(1, Math.abs(base));
  return share < 0.1 ? 1 : share < 0.25 ? 2 : 3;
}
