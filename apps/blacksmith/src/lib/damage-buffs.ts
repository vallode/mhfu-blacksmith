/**
 * The hunter's buffs in the damage calculator: skills, items, Hunting Horn
 * songs and Felyne Kitchen skills, and how they change a weapon's true
 * attack, affinity and element. Pure, for client components. Read from the
 * EU disc's code (a static read, not checked in game):
 *
 * - True attack: EBOOT 0x088D8ED4 (stored to the hunter's +0x380 at
 *   0x088D92E0). The weapon's true raw, plus Powercharm and Powertalon, the
 *   Demondrug slot (the highest of its sources) and the seed slot (the last
 *   item used wins), the Long Sword's spirit glow, then one Attack Up or
 *   Down skill;
 *   then × the Horn's Attack Up and × a low-health skill, each multiply in
 *   floats and truncated.
 * - Affinity: the getter 0x088DA398 (kind 8): the weapon's, plus one
 *   Expert or Critical Eye skill; then, when it's above 0 and the weapon a
 *   melee one, +5 in blue sharpness and +10 in white or purple.
 * - Gunnery Master and King (skills 184 and 185, game_task's
 *   `0x088D6A1C` checks): the Gunlance's shells' power × 1.1 or × 1.2
 *   (0x09B9C25C), and an explosion's power and element × 1.5 or × 2
 *   (Crag S's, 0x09B81970), each truncated.
 * - Element: the getter's 0x088DA740, a tenth of what the game shows ×
 *   Element Attack Up, then × the Horn's Elemental Attack Up, each
 *   truncated; the swing builder (game_task 0x09B6834C) then gives Dual
 *   Blades × 0.7, and their rows 101 to 108 × 0.7 again.
 */
import {
  effectiveRaw,
  ELEMENT_SHARPNESS_MULTIPLIERS,
  SHARPNESS_MULTIPLIERS,
  type HitElement,
} from "./motion-values";
import type { ShotMods } from "./shots";
import type { Weapon } from "./types";

/** Single-precision, as the game's floats. */
const f = Math.fround;

/** Attack Up and Down skills: only one counts, each adding this to true attack. Edgemaster counts as Attack Up (L). */
export const ATTACK_SKILLS = {
  none: 0,
  "up-s": 10,
  "up-m": 15,
  "up-l": 20,
  "down-s": -5,
  "down-m": -10,
  "down-l": -15,
} as const;
export type AttackSkill = keyof typeof ATTACK_SKILLS;

/**
 * What adds to the hunter's +0x38A, one value that each source only raises:
 * the Felyne Kitchen meal's Attack Up, set as the quest starts (EU game_task
 * 0x09A655F0, from the meal's saved result), Demondrug (3) and Mega
 * Demondrug (5) (0x09AAB5FC), and a hit of Demon S (its attack's reaction
 * 14: 3, 0x09A8301C). Items by their English names; `kitchen-s` and
 * `kitchen-l` the meal's (S) and (L), whose 3 and 5 are the community's.
 */
export const DEMONDRUGS = {
  none: 0,
  Demondrug: 3,
  "Mega Demondrug": 5,
  "Demon S": 3,
  "kitchen-s": 3,
  "kitchen-l": 5,
} as const;
export type Demondrug = keyof typeof DEMONDRUGS;

/**
 * Power Seed, Power Pill and Demon Flute share one value (+0x3D4): the last
 * one used replaces the others. Keyed by the items' English names.
 */
export const SEEDS = { none: 0, "Power Seed": 10, "Power Pill": 25, "Demon Flute": 10 } as const;
export type Seed = keyof typeof SEEDS;

/**
 * The Horn's Attack Up, by the song's level (+0x5F8): (S) gives level 1,
 * played again 2; (L) gives 3, played again 4.
 */
export const HORN_ATTACK = { none: 1, s: 1.1, "s-again": 1.15, l: 1.15, "l-again": 1.2 } as const;
export type HornAttack = keyof typeof HORN_ATTACK;

/**
 * Low-health skills, at 40% health or less: Adrenaline+2 (or Fury) × 1.3,
 * Worry × 0.7. Felyne Heroics, a Felyne Kitchen skill, gives × 1.35 at 10
 * health or less instead (and wins over Adrenaline+2).
 */
export const LOW_HEALTH = { none: 1, adrenaline: 1.3, heroics: 1.35, worry: 0.7 } as const;
export type LowHealth = keyof typeof LOW_HEALTH;

/** Expert and Critical Eye skills (Expert and Critical Eye's trees): one counts. */
export const AFFINITY_SKILLS = {
  none: 0,
  "up-1": 10,
  "up-2": 20,
  "up-3": 30,
  "down-1": -5,
  "down-2": -10,
  "down-3": -15,
} as const;
export type AffinitySkill = keyof typeof AFFINITY_SKILLS;

/** The Horn's Elemental Attack Up (+0x6CC bit 0x2000, level +0x606): × 1.15, played again × 1.2. */
export const HORN_ELEMENT = { none: 1, once: 1.15, again: 1.2 } as const;
export type HornElement = keyof typeof HORN_ELEMENT;

/**
 * Gunnery Master and King (the Gunnery tree at +10 and +15): what they
 * multiply a Gunlance shell's power by, and an explosion's power and element.
 */
export const GUNNERY = {
  none: { shell: 1, explosion: 1 },
  master: { shell: 1.1, explosion: 1.5 },
  king: { shell: 1.2, explosion: 2 },
} as const;
export type Gunnery = keyof typeof GUNNERY;

/** Element Attack Up (skill 68). */
export const ELEMENT_ATTACK_UP = 1.2;

/**
 * Art of Unsheathing (activation 189): a draw attack's hits are always
 * critical (EU game_task 0x09B68290 marks the attack, and the swing builder
 * at 0x09B687D0 skips the affinity roll and the sharpness check for it).
 */
export const drawCritical = (b: Buffs) => b.artOfUnsheathing;

export interface Buffs {
  attackSkill: AttackSkill;
  powercharm: boolean;
  powertalon: boolean;
  demondrug: Demondrug;
  seed: Seed;
  hornAttack: HornAttack;
  lowHealth: LowHealth;
  affinitySkill: AffinitySkill;
  elementAttack: boolean;
  /** Art of Unsheathing: draw attacks always critical. */
  artOfUnsheathing: boolean;
  gunnery: Gunnery;
  /** Normal S Up, Pierce S Up and Pellet S Up (`ShotMods` in ./shots). */
  normalUp: boolean;
  pierceUp: boolean;
  pelletUp: boolean;
  /** Felyne Kitchen skills: Felyne Temper (every shot), Felyne Aim (Normal S). */
  felyneTemper: boolean;
  felyneAim: boolean;
  hornElement: HornElement;
  /** Sharpness +1: the calculator starts on that bar. */
  sharpnessPlus: boolean;
}

export const NO_BUFFS: Buffs = {
  attackSkill: "none",
  powercharm: false,
  powertalon: false,
  demondrug: "none",
  seed: "none",
  hornAttack: "none",
  lowHealth: "none",
  affinitySkill: "none",
  elementAttack: false,
  artOfUnsheathing: false,
  gunnery: "none",
  normalUp: false,
  pierceUp: false,
  pelletUp: false,
  felyneTemper: false,
  felyneAim: false,
  hornElement: "none",
  sharpnessPlus: false,
};

/** What the buffs do to a bowgun's shots. */
export const shotMods = (b: Buffs): ShotMods => ({
  temper: b.felyneTemper,
  normalUp: b.normalUp,
  aim: b.felyneAim,
  pierceUp: b.pierceUp,
  pelletUp: b.pelletUp,
  elementAttack: b.elementAttack,
  hornElement: HORN_ELEMENT[b.hornElement],
});

/** A multiply in floats, truncated, as the game does each one. */
const scale = (n: number, by: number) => Math.trunc(f(f(n) * f(by)));

/**
 * The true attack with buffs, from the weapon's true raw. `spiritGlow`:
 * a Long Sword's spirit gauge glowing (+10).
 */
export function buffedAttack(raw: number, b: Buffs, { spiritGlow = false } = {}): number {
  let a =
    raw +
    (b.powercharm ? 6 : 0) +
    (b.powertalon ? 9 : 0) +
    DEMONDRUGS[b.demondrug] +
    SEEDS[b.seed] +
    (spiritGlow ? 10 : 0) +
    ATTACK_SKILLS[b.attackSkill];
  if (b.hornAttack !== "none") a = scale(a, HORN_ATTACK[b.hornAttack]);
  if (b.lowHealth !== "none") a = scale(a, LOW_HEALTH[b.lowHealth]);
  return Math.max(1, a);
}

/** Affinity in percent with skills and, for a melee weapon, its sharpness colour (0 red to 6 purple). */
export function buffedAffinity(weapon: number, b: Buffs, sharpness: number | null): number {
  const a = weapon + AFFINITY_SKILLS[b.affinitySkill];
  if (a <= 0 || sharpness === null) return a;
  return a + (sharpness === 4 ? 5 : sharpness >= 5 ? 10 : 0);
}

/**
 * The affinity a hit rolls: none (0) in red sharpness, as the game rolls it
 * only above red (+0x5F2 above 0), or for a gunner's melee hit (`sharpness`
 * null, at the gunners' level 0).
 */
export const rolledAffinity = (weapon: number, b: Buffs, sharpness: number | null): number =>
  sharpness === null || sharpness === 0 ? 0 : buffedAffinity(weapon, b, sharpness);

/**
 * The affinity a bowgun's bullets and a bow's arrows roll: the weapon's with
 * skills, and no sharpness bonus (EU game_task 0x09B6F830, 0x09B8C4EC).
 */
export const shotAffinity = (w: Weapon, b: Buffs): number =>
  buffedAffinity(Number.parseInt(w.affinity ?? "0", 10) || 0, b, null);

/** What an affinity lands: a critical above 0, a negative one below, none at 0. */
export const affinityKind = (a: number): "critical" | "weak" | null =>
  a > 0 ? "critical" : a < 0 ? "weak" : null;

/** Dual Blades' element: × 0.7 on every hit, and again on rows 101 to 108 (Lunging Slash, Demon Dance's last two). */
export const DUAL_BLADES_ELEMENT = 0.7;
const TWICE_SCALED_ROWS = [101, 108] as const;

/**
 * A hit's element after skills and the Horn: `shown` is the value the
 * game shows (350), the hit carries a tenth of it. Dual Blades' (`dualBlades`)
 * is scaled down, twice on `row`s 101 to 108.
 */
export function hitElementValue(
  shown: number,
  b: Buffs,
  { dualBlades = false, row = 0 }: { dualBlades?: boolean; row?: number } = {},
): number {
  let v = Math.trunc(shown / 10);
  if (b.elementAttack) v = scale(v, ELEMENT_ATTACK_UP);
  if (b.hornElement !== "none") v = scale(v, HORN_ELEMENT[b.hornElement]);
  if (dualBlades) {
    v = scale(v, DUAL_BLADES_ELEMENT);
    if (row >= TWICE_SCALED_ROWS[0] && row <= TWICE_SCALED_ROWS[1])
      v = scale(v, DUAL_BLADES_ELEMENT);
  }
  return Math.min(255, v);
}

/** The elements that deal damage, by the data's names. */
const ELEMENT_TYPES: Record<string, HitElement["type"]> = {
  Fire: "fire",
  Water: "water",
  Thunder: "thunder",
  Ice: "ice",
  Dragon: "dragon",
};

/** One of a weapon's attributes: a damaging element's type, or null for a status. */
export interface WeaponAttribute {
  type: HitElement["type"] | null;
  shown: number;
}

/** A weapon's attributes in order (two for a dual-element Dual Blades), statuses as null. */
export const weaponAttributes = (
  elements: { name: string; attack: number }[] | null | undefined,
): WeaponAttribute[] =>
  (elements ?? []).map((e) => ({ type: ELEMENT_TYPES[e.name] ?? null, shown: e.attack }));

/**
 * The element a hit carries, or null: a dual-attribute weapon's hit takes
 * the attribute of its blade (`blade` 1 the first, 2 the second), and a
 * status deals no element damage.
 */
export function hitElement(
  attributes: WeaponAttribute[],
  b: Buffs,
  hit: { row: number; blade?: 1 | 2 },
  dualBlades: boolean,
): HitElement | null {
  const a = attributes.length > 1 ? attributes[(hit.blade ?? 1) - 1] : attributes[0];
  if (!a?.type) return null;
  return { type: a.type, value: hitElementValue(a.shown, b, { dualBlades, row: hit.row }) };
}

/** The last sharpness colour a bar reaches, or -1 for an empty or missing one. */
/** The highest sharpness level a bar reaches (0 red … 6 purple), or -1 for no bar. */
export const topSharpness = (bar: Weapon["sharpness"]) =>
  (bar ?? []).findLastIndex((n) => Number(n) > 0);

/**
 * A weapon's effective raw with no skills or items: at the last colour of
 * its sharpness bar, and of Sharpness +1's (`plus`, null when the skill
 * doesn't reach a new colour). Null for a weapon without a bar (gunners).
 */
export function weaponEffectiveRaw(w: Weapon): { normal: number; plus: number | null } | null {
  const top = topSharpness(w.sharpness);
  if (top < 0 || w.raw_attack === undefined) return null;
  const affinity = Number.parseInt(w.affinity ?? "0", 10) || 0;
  const at = (level: number) =>
    Math.round(
      effectiveRaw(
        w.raw_attack!,
        SHARPNESS_MULTIPLIERS[level]!,
        rolledAffinity(affinity, NO_BUFFS, level),
      ),
    );
  const plusTop = topSharpness(w.sharpness_plus);
  return { normal: at(top), plus: plusTop > top ? at(plusTop) : null };
}

/**
 * A weapon's element per hit with no skills: a tenth of each shown value
 * (truncated, as the game takes it) × the element sharpness multiplier, at
 * the last colour of its bar and of Sharpness +1's (`plus`, null when the
 * skill doesn't reach a new colour). Statuses, and weapons without a bar,
 * have none; Dual Blades' × 0.7 is a per-hit scale and isn't applied.
 */
export function weaponEffectiveElement(
  w: Weapon,
): { name: string; normal: number; plus: number | null }[] {
  const top = topSharpness(w.sharpness);
  if (top < 0) return [];
  const plusTop = topSharpness(w.sharpness_plus);
  return (w.elements ?? []).flatMap((e) => {
    if (!ELEMENT_TYPES[e.name] || typeof e.attack !== "number") return [];
    const hit = Math.trunc(e.attack / 10);
    const at = (level: number) => Math.round(hit * ELEMENT_SHARPNESS_MULTIPLIERS[level]!);
    return [{ name: e.name, normal: at(top), plus: plusTop > top ? at(plusTop) : null }];
  });
}
