import type { Availability, GearVia } from "./availability";
import type { Tier } from "./min-rank";
import type { Crowns } from "./crowns";

/** One rapid fire ammo; `level` only for ammo with several levels. */
export interface RapidFireAmmo {
  name: string;
  level?: number;
}

export interface Material {
  name: string;
  amount: string | number;
  type: string;
  color: string;
  /** Armor: a key material. The smithy lists the piece once every key has been found. */
  key?: boolean;
}

export interface WeaponElement {
  name: string;
  attack: number;
}

export interface ShellingInfo {
  type: string;
  level: number;
}

export interface AmmoEntry {
  name: string;
  capacity: number[];
}

export interface ShotEntry {
  name: string;
  level: number;
}

export interface Melody {
  combo: string[];
  effect: string;
  description: string | null;
  duration: string | null;
  extended_effect: string | null;
  extended_duration: string | null;
}

/** Earliest quest progress at which gear can be made (see min-rank.ts). */
export type MinRank = Tier;

export interface Weapon {
  name: string;
  slug: string;
  type: string;
  attack?: number;
  raw_attack?: number;
  max_attack?: number;
  affinity?: string;
  slots?: number;
  rarity?: number;
  bonus?: string | null;
  sharpness?: (string | number)[];
  sharpness_plus?: (string | number)[];
  elements?: WeaponElement[] | null;
  notes?: string[] | null;
  /** Hunting horn songs its notes can play. */
  melodies?: Melody[];
  shelling?: ShellingInfo | null;
  /** Light bowguns: the ammo it rapid fires, named as its ammo lists name it. */
  rapid_fire?: RapidFireAmmo[] | null;
  recoil?: string | null;
  reload?: string | null;
  create_cost?: number | null;
  improve_cost?: number | null;
  /** A single source is a bare string; several are a list. */
  improve_from?: string | string[] | null;
  improve_to?: string[] | null;
  create_mats?: Material[] | null;
  improve_mats?: Material[] | null;
  alternative_create_mats?: Material[] | null;
  ammo?: AmmoEntry[] | null;
  status_ammo?: AmmoEntry[] | null;
  element_ammo?: AmmoEntry[] | null;
  misc_ammo?: AmmoEntry[] | null;
  coatings?: string[] | null;
  shots?: ShotEntry[] | null;
  skills?: string[] | null;
  color?: string | null;
  /** Derived from quest drops and recipes; absent when no route is known. */
  min_rank?: MinRank;
  /** Earliest progress on each track and what decides it (lib/availability); absent with no route. */
  availability?: Availability<GearVia>;
}

export interface WeaponTreeNode {
  slug: string;
  name: string;
  type: string;
  rarity?: number;
  color?: string;
  /** The weapon's element, lower-case ("fire"); the first one of a dual-element weapon. */
  element?: string;
  /** Every element of a dual-element weapon, in order; absent for one element or none. */
  elements?: string[];
  /** Earliest quest progress needed to make it; absent when no route is known. */
  min_rank?: MinRank;
  /** Armor only: defence at the highest upgrade level. */
  max_defence?: number;
  /**
   * The weapon is also listed further up the tree, under another weapon it
   * can be upgraded from, and its own upgrades are listed there: this row has
   * no children of its own.
   */
  alias?: boolean;
  /**
   * The page of the weapon this one is upgraded from, when the tree row isn't
   * nested under it any more (its parent was pruned out of the tree).
   */
  parentHref?: string;
  /**
   * Armor only: the piece's version family, shared with its versions at the
   * other ranks (Rathalos Helm, Rathalos Helm S, Rathalos Helm X).
   */
  family?: number;
  /**
   * Shown faded: outside the tree's filter, but kept for context (an armor
   * piece's versions at other ranks under a rank filter).
   */
  dimmed?: boolean;
  children?: WeaponTreeNode[];
}

export interface ArmorSkill {
  name: string;
  amount: string | number;
}

export interface ArmorPiece {
  name: string;
  slug: string;
  type: string;
  hr?: string | number;
  elder?: string | number;
  rank: string;
  /** Derived from quest drops and recipes; absent when no route is known. */
  min_rank?: MinRank;
  /** Earliest progress on each track and what decides it (lib/availability); absent with no route. */
  availability?: Availability<GearVia>;
  defence?: string | number;
  /** Defence at the highest upgrade level, after Ukanlos opens the last True Armor Sphere levels. */
  max_defence?: number;
  /** Defence at the highest upgrade level before Ukanlos. */
  max_defence_pre_ukanlos?: number;
  fire_res?: string | number;
  thunder_res?: string | number;
  dragon_res?: string | number;
  water_res?: string | number;
  ice_res?: string | number;
  sex?: string;
  hunter_type?: string;
  rarity?: string | number;
  slots?: number;
  create_cost?: string | number | null;
  skills?: ArmorSkill[];
  create_mats?: Material[];
  /**
   * The materials whose finding lists the piece in the smithy (the game's
   * key materials), whatever the hunter's rank; absent when it has none.
   */
  smithy_keys?: string[];
  /** A second recipe for the same piece (e.g. Felyne Piercing). */
  alternative_create_mats?: Material[];
}

export interface HitzoneValues {
  cut?: string;
  bash?: string;
  shot?: string;
  fir?: string;
  wtr?: string;
  thn?: string;
  ice?: string;
  drg?: string;
  ko?: string;
}

export interface MonsterDrop {
  /** Item name without the quantity suffix ("Plesioth Scale", not "Plesioth Scale x2") */
  name: string;
  chance: string;
  /** How many you get, when the source says so ("x2") */
  quantity?: number;
  /** Icon type and colour of the matching material, when it has one */
  type?: string;
  color?: string;
}

/** One break reward and the body parts behind it (from the disc; see packages/mhfu-extract `monsters/breaks.ts`). */
export interface MonsterBreak {
  /** The break's drop group label without "break " ("head", "wing"). */
  name: string;
  /** Body parts: the `part` numbers of the monster's hitbox capsules. */
  parts: number[];
  /** Flinches of a part that break it; null when another event does. */
  flinches: number | null;
  /** Every listed part must reach the count (else any one). */
  all_parts?: boolean;
  /** Other parts that must have flinched once as well (Khezu's head). */
  also_flinched?: number[];
  /** Fraction of max HP the monster must be under. */
  below_hp?: number;
  /** Damage the part must have taken; "unidentified" when the game's flag for it isn't known yet. */
  damage?: "cut" | "fire" | "dragon" | "unidentified";
  /**
   * A tail cut: the cutting damage the tail takes before it comes off. Its
   * one part is flinch counter 8, which has no hitboxes; the tail hitzone's
   * stand in for them (`breakOnCapsule`).
   */
  cut?: number;
}

export interface Monster {
  name: string;
  slug: string;
  type: string;
  description?: string;
  hitzones?: Record<string, HitzoneValues>;
  drops?: Record<string, Record<string, MonsterDrop[]>>;
  /** HP before a quest's multiplier, from the disc */
  base_hp?: number;
  /** The size at 100 percent, as the Guild Card shows sizes (from the disc) */
  base_size?: number;
  /**
   * The size the game draws the model at, against its own units, at size
   * 100 (from the disc): the 3D viewer's hunter stands at 1/base_scale
   * beside it.
   */
  base_scale?: number;
  /** Guild Card crown thresholds, in percent of `base_size` (src/lib/crowns.ts) */
  crowns?: Crowns;
  /** The game's small monsters (the disc's quest multiplier set 0). Only in `data/`. */
  small?: boolean;
  /**
   * The smallest and largest size, in percent of `base_size`, the monster
   * rolls across its quests (scripts/lib/quest-bundle.ts monsterSizeRanges);
   * absent for monsters that are always 100.
   */
  size_range?: { min: number; max: number };
  /** Breakable parts, one entry per break reward */
  breaks?: MonsterBreak[];
  /**
   * Damage each body part (hitbox capsule `part`) takes before the monster
   * flinches, before quest scaling; null where there's no such part. One
   * value is one counter for the whole body (`wholeBodyFlinch`). Only in
   * `data/`: the site's bundles carry `hitzone_flinch` instead.
   */
  flinch_thresholds?: (number | null)[];
  /**
   * Each hitzone row's flinch threshold, by hitzone part: one value or a
   * range ("100–160", see `flinchThreshold`). Worked out by the data build
   * from `flinch_thresholds` and the monster's hitboxes. Rows without one
   * are absent; the field is absent without hitboxes or thresholds.
   */
  hitzone_flinch?: Record<string, string>;
  /** `hitzone_flinch` is one counter for the whole body: damage to any part counts toward it. */
  flinch_shared?: boolean;
  /** Status tolerances from the disc; null where the monster is immune. */
  tolerances?: MonsterTolerances;
  /** Its strongest roar, from the disc: small (Earplug stops it) or large (High Grade Earplug); absent if none. */
  roar?: MonsterRoar;
  /** Its strongest wind pressure, from the disc, by the Wind Pressure skill that stops it; absent if none. */
  wind?: MonsterWind;
  /** True if it makes tremors (Quake Resistance stops them), from the disc. */
  tremor?: boolean;
  /** What hunting items do to it, from the disc (lib/monster-item-effects). */
  item_effects?: MonsterItemEffects;
}

/** The state in which a monster gets out of a Pitfall Trap at once (most of the time). */
export type PitfallEscape = "enraged" | "calm";

export type SonicBombOnly = "burrowed" | "swimming" | "invisible" | "flying" | "some_moves";

/** What hunting items do to a monster; null where it is immune (or doesn't eat meat). Times are in ticks. */
export interface MonsterItemEffects {
  /**
   * A Pitfall Trap holds it `duration` ticks; `unnoticed` if it hadn't
   * noticed a hunter when it fell in and `enraged` while enraged, where
   * those differ; `escapes`: it gets out at once in that state (most of
   * the time); `stumbles`: it trips and flies straight out.
   */
  pitfall_trap: {
    duration?: number;
    unnoticed?: number;
    enraged?: number;
    escapes?: PitfallEscape;
    stumbles?: true;
  } | null;
  /** Ticks a Shock Trap holds it. */
  shock_trap: number | null;
  /** Ticks a Flash Bomb blinds it; `except_burrowed`: not while it is under ground. */
  flash_bomb: { duration: number; except_burrowed?: true } | null;
  /**
   * A Sonic Bomb makes it react: `only` in that state (`some_moves`: for a
   * moment during some of its moves); `duration`: ticks it stays stuck once
   * forced out.
   */
  sonic_bomb: { only?: SonicBombOnly; duration?: number } | null;
  /**
   * It eats meat once its stamina is down to 60%: `buildup` is what a
   * Poisoned, Drugged or Tainted Meat adds to its poison, sleep or
   * paralysis; `in_combat`: still after it has noticed a hunter.
   */
  meat: { buildup: number; in_combat?: true } | null;
}

export type MonsterRoar = "small" | "large";
export type MonsterWind = "weak" | "strong" | "dragon";

/**
 * A status's buildup: it takes `initial` to trigger, `increase` more each
 * time after; the buildup drains by `recovery` every `recovery_time` ticks,
 * and the status lasts `duration` ticks.
 */
export interface StatusTolerance {
  initial: number;
  increase: number;
  recovery: number;
  recovery_time: number;
  duration: number;
}

/** Poison's buildup, plus `damage` every `damage_interval` ticks for `total_time` ticks. */
export interface PoisonTolerance {
  initial: number;
  increase: number;
  recovery: number;
  recovery_time: number;
  damage: number;
  damage_interval: number;
  total_time: number;
}

export interface MonsterTolerances {
  paralysis: StatusTolerance | null;
  sleep: StatusTolerance | null;
  ko: StatusTolerance | null;
  poison: PoisonTolerance | null;
}

export interface Decoration {
  name: string;
  slug: string;
  type: string;
  color?: string;
  rarity?: number;
  slots?: number;
  create_cost?: number | null;
  skills?: string[];
  create_mats?: Material[];
  /** In-game item ID (data/items.json); decoded bundles only. */
  item_id?: number;
  /** A second recipe; the game lists the jewel once for each. */
  alternative_create_mats?: Material[] | null;
  /** Earliest quest progress it can be made at (generated, see min-rank.ts). */
  min_rank?: MinRank;
  /** Earliest progress on each track and what decides it (lib/availability); absent with no route. */
  availability?: Availability<GearVia>;
}
