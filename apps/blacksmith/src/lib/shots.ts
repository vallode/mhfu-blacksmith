/**
 * Bowgun shot damage: the damage calculator's Shots table. Pure, for client
 * components. How the game works it out is a static read of the EU disc's
 * code (packages/mhfu-extract `tables/shots.ts`), not checked in game, and
 * leaves out rapid fire and the monster's state.
 *
 * Skills and Felyne Kitchen skills (`ShotMods`) scale a bullet's attack as it
 * is fired (EU game_task 0x09B70484 and on, the flags set at 0x09B70130): its
 * attack factor, true attack / 100, × 1.05 for Felyne Temper on every bullet,
 * then by its shot ID × 1.1 for Normal S Up (and × 1.1 again for Felyne Aim)
 * on Normal S, × 1.1 for Pierce S Up on Pierce S and × 1.3 for Pellet S Up
 * on Pellet S, each multiply in floats; its power is its motion value × the
 * factor, truncated. Flame, Water, Thunder and Freeze S's element takes the
 * factor with Felyne Temper alone, and those four and Dragon S's then × 1.2
 * for Element Attack Up and × the Horn's Elemental Attack Up, each truncated.
 *
 * Affinity: each bullet rolls once as it is made (EU 0x09B6F830, the
 * hunter's affinity with skills and no sharpness bonus), and a critical
 * (bullet +0x128 = 1) or negative one (2) multiplies the attack factor by
 * 1.25 or 0.75 after the S Up skills (0x09B70A08), so the power changes and
 * the element doesn't. A pierce shot re-arms after each hit without rolling
 * again (0x09B71D88), so all its hits share the roll; whether Pellet S's
 * pellets roll apart is untraced. Clust S's bomblets skip the roll.
 */
import { defended, type HitKind } from "./motion-values";
import type { BowArrowsFile } from "./arrows";
import type { Weapon } from "./types";

/** The element columns of a monster part's hitzones. */
export type ShotElement = "fire" | "water" | "thunder" | "ice" | "dragon";
export const SHOT_ELEMENTS: readonly ShotElement[] = ["fire", "water", "thunder", "ice", "dragon"];

/** A bowgun ammo that deals damage (data/motion-values.json `shots`). */
export interface ShotValue {
  /** The game's shot ID. */
  shot: number;
  /** The ammo's name and level, as the weapons' ammo lists give them. */
  ammo: string;
  level: number;
  motion_value: number;
  /** How many times it hits (a pierce shot's hits, Pellet S's pellets), when more than once. */
  hits?: number;
  element?: { type: ShotElement; value: number; attack_scaled?: true };
  /** What it bursts into after it hits: Crag S's explosion, Clust S's bomblets. */
  explosion?: ShotExplosion;
}

/**
 * An explosion's attack: fixed damage, as its hits read no shot hitzone and
 * no bowgun multiplier, plus its element on that element's hitzone.
 */
export interface ShotExplosion {
  /** Its damage, or with `attack_scaled` a motion value scaled like a shot's. */
  power: number;
  attack_scaled?: true;
  /** How many: Clust S's bomblets. */
  hits?: number;
  element?: { type: ShotElement; value: number };
}

/** public/data/shots.json: data/motion-values.json's shots, and the Bow's arrows (`bow_arrows`). */
export interface ShotsFile {
  bowgun_shot_multiplier: number;
  shots: ShotValue[];
  /** Missing when the disc's arrow tables weren't found. */
  arrows?: BowArrowsFile;
}

/** A monster part's shot and element hitzones. */
export type ShotHitzones = { shot: number } & Record<ShotElement, number>;

/** The weapon's capacity lists, each ammo's levels in order. */
const ammoLists = (w: Weapon) => [w.ammo, w.status_ammo, w.element_ammo, w.misc_ammo];

/** Whether the bowgun loads the shot (a capacity above 0 for its level). */
export const loadsShot = (w: Weapon, s: ShotValue) =>
  ammoLists(w).some((list) =>
    list?.some((a) => a.name === s.ammo && Number(a.capacity[s.level - 1] ?? 0) > 0),
  );

/** Single-precision, as the game's floats. */
const f = Math.fround;

/** Truncated and held to 1–255, as a bullet's byte values are. */
const byte = (n: number) => Math.min(255, Math.max(1, Math.trunc(n)));

/**
 * A value scaled by an attack factor (true attack / 100, the hunter's
 * +0x380, with any skills on it), truncated and held to 1–255, as a
 * bullet's power and attack-scaled element are (EU game_task 0x09B703C8).
 */
export const shotPower = (trueAttack: number, value: number, factor = f(trueAttack / 100)) =>
  byte(f(value * factor));

/** The skills and Felyne Kitchen skills that change a bowgun's shots. */
export interface ShotMods {
  /** Felyne Temper (Kitchen): every bullet × 1.05. */
  temper?: boolean;
  /** Normal S Up: Normal S × 1.1. */
  normalUp?: boolean;
  /** Felyne Aim (Kitchen): Normal S × 1.1, on top of Normal S Up. */
  aim?: boolean;
  /** Pierce S Up: Pierce S × 1.1. */
  pierceUp?: boolean;
  /** Pellet S Up: Pellet S × 1.3. */
  pelletUp?: boolean;
  /** Element Attack Up: the elemental shots' element × 1.2. */
  elementAttack?: boolean;
  /** The Horn's Elemental Attack Up on the elemental shots: × 1.15, or × 1.2 played again. */
  hornElement?: number;
  /** The bullet's affinity roll: a critical × 1.25, a negative one × 0.75 on its power. */
  hit?: HitKind;
}

/** A critical's and a negative critical's multiplier on a bullet's attack factor (EU 0x09B70A18, 0x09B70A3C). */
export const SHOT_CRITICAL: Record<HitKind, number> = { normal: 1, critical: 1.25, weak: 0.75 };

/** Shot IDs: Normal S, Pierce S and Pellet S Lv1–3; Flame to Freeze S; Dragon S. */
const NORMAL = [0, 2];
const PIERCE = [3, 5];
const PELLET = [6, 8];
const ELEMENTAL = [15, 18];
const DRAGON = 19;
const within = (id: number, [lo, hi]: number[]) => id >= lo! && id <= hi!;

/** × `by` in floats, as the game multiplies a bullet's attack factor. */
const times = (n: number, by: number) => f(n * f(by));

/** A bullet's attack factor once Felyne Temper is on it: what an elemental shot's element is scaled by. */
const temperedFactor = (trueAttack: number, mods: ShotMods) => {
  const factor = f(trueAttack / 100);
  return mods.temper ? times(factor, 1.05) : factor;
};

/** A shot's attack factor with the skills on it, for its power (EU game_task 0x09B704E8 to 0x09B7056C). */
export function shotFactor(trueAttack: number, shot: number, mods: ShotMods = {}): number {
  let factor = temperedFactor(trueAttack, mods);
  if (within(shot, NORMAL)) {
    if (mods.normalUp) factor = times(factor, 1.1);
    if (mods.aim) factor = times(factor, 1.1);
  } else if (within(shot, PIERCE) && mods.pierceUp) factor = times(factor, 1.1);
  else if (within(shot, PELLET) && mods.pelletUp) factor = times(factor, 1.3);
  if (mods.hit && mods.hit !== "normal") factor = times(factor, SHOT_CRITICAL[mods.hit]);
  return factor;
}

/**
 * A shot's element as it hits: an attack-scaled one × the attack factor
 * (with Felyne Temper only for Flame to Freeze S, EU 0x09B70570; by true
 * attack alone otherwise, 0x09B7096C), then Element Attack Up and the Horn
 * on the elemental shots and Dragon S (0x09B70770 on), each truncated.
 */
export function shotElement(trueAttack: number, s: ShotValue, mods: ShotMods = {}): number {
  const e = s.element!;
  const elemental = within(s.shot, ELEMENTAL);
  let v = !e.attack_scaled
    ? e.value
    : elemental
      ? shotPower(trueAttack, e.value, temperedFactor(trueAttack, mods))
      : shotPower(trueAttack, e.value);
  if (elemental || s.shot === DRAGON) {
    if (mods.elementAttack) v = byte(times(v, 1.2));
    if (mods.hornElement && mods.hornElement !== 1) v = byte(times(v, mods.hornElement));
  }
  return v;
}

/**
 * One hit of a shot on a part: its power × the shot hitzone × the bowgun
 * multiplier, truncated, plus its element × that element's hitzone,
 * truncated (EU game_sub 0x09C441A8 and on).
 */
export function shotHitDamage(
  trueAttack: number,
  s: ShotValue,
  zone: ShotHitzones,
  multiplier: number,
  mods: ShotMods = {},
): number {
  const power = shotPower(trueAttack, s.motion_value, shotFactor(trueAttack, s.shot, mods));
  const raw = Math.trunc(f(f(multiplier) * f(power * f(zone.shot / 100))));
  const e = s.element;
  if (!e) return raw;
  return raw + elementDamage(shotElement(trueAttack, s, mods), zone[e.type]);
}

/** An element value's damage on its hitzone, truncated. */
const elementDamage = (value: number, zone: number) => Math.trunc(f(value * f(zone / 100)));

/** × `by` in floats, truncated and held to 1–255, as Gunnery raises an explosion's values (EU game_task 0x09B81970). */
const gunneryScaled = (value: number, by: number) =>
  by === 1 ? value : Math.min(255, Math.max(1, Math.trunc(f(f(value) * f(by)))));

/**
 * One of a shot's explosions: its power as it is, or scaled by true attack
 * like a shot's (Clust S's bomblets), plus its element (EU game_sub: an
 * attack off the shot path multiplies its power by 1). Gunnery (`gunnery`,
 * Master's × 1.5 or King's × 2) raises a fixed explosion's (Crag S's) power
 * and element; the bomblets are bullets, which it doesn't touch.
 */
/** A fixed explosion's (Crag S's) power, raised by Gunnery's `gunnery`. */
export function fixedExplosionPower(e: ShotExplosion, gunnery = 1) {
  return gunneryScaled(e.power, gunnery);
}

export function explosionHitDamage(
  trueAttack: number,
  e: ShotExplosion,
  zone: ShotHitzones,
  gunnery = 1,
  mods: ShotMods = {},
) {
  const by = e.attack_scaled ? 1 : gunnery;
  // The bomblets are bullets (shot ID 32), so Felyne Temper scales them too.
  const power = e.attack_scaled
    ? shotPower(trueAttack, e.power, temperedFactor(trueAttack, mods))
    : fixedExplosionPower(e, by);
  return (
    power +
    (e.element ? elementDamage(gunneryScaled(e.element.value, by), zone[e.element.type]) : 0)
  );
}

/** One hit of a shot, with the quest's `defense` multiplier on it. */
export const shotHit = (
  trueAttack: number,
  s: ShotValue,
  zone: ShotHitzones,
  multiplier: number,
  defense = 1,
  mods: ShotMods = {},
) => defended(shotHitDamage(trueAttack, s, zone, multiplier, mods), defense);

/** A shot's damage over all its hits, on the one part, and every explosion's after them. */
export const shotDamage = (
  trueAttack: number,
  s: ShotValue,
  zone: ShotHitzones,
  multiplier: number,
  /** The quest's defense multiplier for the monster, on each hit. */
  defense = 1,
  /** Gunnery Master's or King's multiplier on Crag S's explosion. */
  gunnery = 1,
  mods: ShotMods = {},
) =>
  shotHit(trueAttack, s, zone, multiplier, defense, mods) * (s.hits ?? 1) +
  (s.explosion
    ? // A fixed explosion (Crag S's) is left unscaled, as it ignores attack
      // and hitzone; whether the game applies the defense to it is unchecked.
      (s.explosion.attack_scaled
        ? defended(explosionHitDamage(trueAttack, s.explosion, zone, 1, mods), defense)
        : explosionHitDamage(trueAttack, s.explosion, zone, gunnery)) * (s.explosion.hits ?? 1)
    : 0);
