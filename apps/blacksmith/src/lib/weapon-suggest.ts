/**
 * Weapons to go with a set search's result: the strongest weapons of a class
 * that have room for the jewels the search put in the weapon (at least its
 * weapon slots), and that the hunter can make at the search's quest
 * progress.
 */
import { WEAPON_TYPES, type WeaponType } from "./constants";
import type { Tier } from "./min-rank";
import type { AvailabilityTrack } from "./availability";
import { canMake, firstRoute, reachOf, reachOfTier, type QuestProgress } from "./quest-progress";
import type { Weapon } from "./types";
import { SHARPNESS_MULTIPLIERS } from "./motion-values";

const GUNNER_TYPES: readonly WeaponType[] = ["light-bowgun", "heavy-bowgun", "bow"];

/** The weapon classes a Blademaster or a Gunner uses, in the site's order. */
export function weaponTypesFor(hunterType: string): WeaponType[] {
  const gunner = hunterType === "Gunner";
  return WEAPON_TYPES.filter((t) => GUNNER_TYPES.includes(t) === gunner);
}

export interface WeaponSuggestQuery {
  /** The weapon slots the search assumed: suggestions have at least these. */
  slots: number;
  /** The quest progress the search kept to, if any. */
  progress?: QuestProgress | null;
  /** How many to suggest (default 8). */
  limit?: number;
}

/** Unused debug entries in the weapon data ("dummy (Pirate J Cannon)"). */
const isDummy = (w: Weapon) => w.name.toLowerCase().startsWith("dummy");

/**
 * The raw damage multiplier of the weapon's starting sharpness. A weapon's
 * sharpness lists how long each colour lasts, so its last colour is the one
 * it starts in.
 */
function sharpnessMultiplier(w: Weapon): number {
  const top = (w.sharpness ?? []).findLastIndex((n) => Number(n) > 0);
  return top < 0 ? 1 : (SHARPNESS_MULTIPLIERS[top] ?? 1);
}
/** Attack at the weapon's starting sharpness (gunners have none: just attack). */
const power = (w: Weapon) => (w.attack ?? 0) * sharpnessMultiplier(w);

const affinity = (w: Weapon) => Number.parseInt(w.affinity ?? "0", 10) || 0;
const elementAttack = (w: Weapon) => (w.elements ?? []).reduce((n, e) => n + e.attack, 0);

/**
 * One class's weapons (a weapon bundle, all of one type) that fit the search,
 * best first: attack at its starting sharpness, then affinity, element, more
 * slots and rarity. Attack is only compared within a class, where its
 * multiplier is the same.
 */
export function suggestWeapons(weapons: Weapon[], query: WeaponSuggestQuery): Weapon[] {
  return weapons
    .filter((w) => !isDummy(w) && weaponMisfit(w, query) === null)
    .sort(strongestFirst)
    .slice(0, query.limit ?? 8);
}

const strongestFirst = (a: Weapon, b: Weapon) =>
  power(b) - power(a) ||
  affinity(b) - affinity(a) ||
  elementAttack(b) - elementAttack(a) ||
  (b.slots ?? 0) - (a.slots ?? 0) ||
  (b.rarity ?? 0) - (a.rarity ?? 0) ||
  a.name.localeCompare(b.name);

/**
 * Why a weapon isn't suggested: too few slots, made later than the search
 * allows, or no known way to make it (Training School gear).
 */
export type WeaponMisfit =
  | { kind: "slots"; slots: number }
  /** Its first route: on the Village, the Guild, both together or the Event Quests. */
  | { kind: "later"; track: AvailabilityTrack; needs: Tier }
  | { kind: "noRoute" };

export function weaponMisfit(w: Weapon, query: WeaponSuggestQuery): WeaponMisfit | null {
  if ((w.slots ?? 0) < query.slots) return { kind: "slots", slots: w.slots ?? 0 };
  // No progress means no filter, as for armor (`canMake`).
  if (!w.min_rank) return query.progress ? { kind: "noRoute" } : null;
  const reach = reachOf(w.availability) ?? reachOfTier(w.min_rank);
  const first = firstRoute(reach);
  if (!first) return { kind: "noRoute" };
  if (!canMake(reach, query.progress ?? null)) {
    return { kind: "later", track: first.track, needs: first.tier };
  }
  return null;
}

/**
 * One class's weapons that `matches` keeps (a name search), suggested or
 * not: those that fit the search first, then the rest, strongest first.
 */
export function findWeapons(
  weapons: Weapon[],
  query: WeaponSuggestQuery,
  matches: (w: Weapon) => boolean,
): { weapon: Weapon; misfit: WeaponMisfit | null }[] {
  return weapons
    .filter((w) => !isDummy(w) && matches(w))
    .map((weapon) => ({ weapon, misfit: weaponMisfit(weapon, query) }))
    .sort((a, b) => Number(!!a.misfit) - Number(!!b.misfit) || strongestFirst(a.weapon, b.weapon));
}
