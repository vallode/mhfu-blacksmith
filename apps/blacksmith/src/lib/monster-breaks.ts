import type { HitboxCapsule } from "./models";
import type { MonsterBreak } from "./types";

const DAMAGE: Record<NonNullable<MonsterBreak["damage"]>, string> = {
  cut: "cutting",
  fire: "fire",
  dragon: "dragon",
  unidentified: "a not yet identified kind of",
};

const SUFFIX: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };

const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (SUFFIX[n % 10] ?? "th")}`;
};

/**
 * What it takes to break a part, as short phrases: "2nd flinch", "under
 * 50% HP", "dragon damage". `also` names the parts that must have flinched too. Empty when the game breaks it on an event
 * rather than a flinch count.
 */
export function breakConditions(b: MonsterBreak, also?: string): string[] {
  const out: string[] = [];
  if (b.flinches !== null) {
    const each = b.all_parts && b.parts.length > 1 ? " of each" : "";
    out.push(`${ordinal(b.flinches)} flinch${each}`);
  }
  if (b.also_flinched?.length) out.push(also ? `${also} flinched too` : "other parts flinched too");
  if (b.below_hp !== undefined) out.push(`under ${Math.round(b.below_hp * 100)}% HP`);
  if (b.cut !== undefined) out.push(`cut off by ${b.cut} cutting damage`);
  else if (b.damage) out.push(`${DAMAGE[b.damage]} damage`);
  return out;
}

/** The hitzone a tail cut's hitboxes are drawn from: counter 8 has none of its own. */
export const TAIL_HITZONE = "tail";

/**
 * Whether a hitbox capsule is one of a break's: its body part is the
 * break's, or for a tail cut, the capsule is in the tail hitzone.
 */
export function breakOnCapsule(b: MonsterBreak, capsule: HitboxCapsule): boolean {
  if (b.cut !== undefined) return capsule.parts.includes(TAIL_HITZONE);
  return b.parts.includes(capsule.part);
}

/** Key of a break in the highlight state, distinct from hitzone part names. */
export const breakKey = (index: number) => `break:${index}`;

/** The break index a highlight key names, or null if it names a hitzone part. */
export function breakIndex(key: string): number | null {
  const match = /^break:(\d+)$/.exec(key);
  return match ? Number(match[1]) : null;
}

/**
 * Whether a monster's `flinch_thresholds` are one counter for its whole
 * body: the game's flinch mode 1, where every part's damage goes into part
 * 0's counter (mhfu-extract `hitzones.ts` `readFlinchThresholds`).
 */
export const wholeBodyFlinch = (thresholds: (number | null)[]): boolean => thresholds.length === 1;

/**
 * A hitzone row's flinch threshold from its body parts' (`Monster.flinch_thresholds`
 * by capsule `part`): one value, or "min–max" when the row covers parts with
 * different ones. Null when none of the parts has one. With one counter for
 * the whole body (`wholeBodyFlinch`), every row has its value.
 */
export function flinchThreshold(thresholds: (number | null)[], parts: number[]): string | null {
  if (wholeBodyFlinch(thresholds)) return thresholds[0] == null ? null : String(thresholds[0]);
  const values = parts
    .map((part) => thresholds[part])
    .filter((v): v is number => typeof v === "number");
  if (values.length === 0) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? String(min) : `${min}–${max}`;
}
