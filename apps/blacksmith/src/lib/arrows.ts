/**
 * Bow arrow damage: the damage calculator's Arrows table. Pure, for client
 * components. How the game works it out is a static read of the EU disc's
 * code (packages/mhfu-extract `tables/arrows.ts`), not checked in game.
 *
 * Per arrow: power = trunc(MV × factor), held to 1–255, the factor a float32
 * product of true attack / 100 and the multipliers that apply (Felyne
 * Temper, a Power Coating, the charge level's, the S Up skill for the
 * arrow's kind); then × the distance stage's multiplier, truncated and held
 * to 1–255. A hit deals trunc(power × shot hitzone / 100) (a bow takes no
 * bowgun multiplier) plus trunc(element × element hitzone / 100), the
 * element × the charge level's element multiplier. A volley's arrows share
 * one affinity roll (EU 0x09B8C4EC), whose critical (× 1.25) or negative one
 * (× 0.75) is in the factor; the element doesn't take it.
 */
import { defended, type HitKind } from "./motion-values";
import type { ShotElement, ShotHitzones } from "./shots";
import type { Weapon } from "./types";

export type ArrowKind = "rapid" | "scatter" | "pierce";

export interface BowArrow {
  motion_value: number;
  /** How many times a piercing arrow can hit, when more than once. */
  hits?: number;
}

/** What a charge shot fires (data/motion-values.json `bow_arrows.shots`). */
export interface BowShotArrows {
  /** As the weapons' `shots` name it. */
  type: string;
  level: number;
  kind: ArrowKind;
  arrows: BowArrow[];
}

/** data/motion-values.json's `bow_arrows`, in public/data/shots.json's `arrows`. */
export interface BowArrowsFile {
  /** By charge level, Lv1 first. */
  charge_multipliers: number[];
  /** Lv1's with Kitchen skill 18. */
  felyne_charge_multiplier: number;
  element_multipliers: number[];
  /** By distance stage; stage 1 is the critical distance. */
  distance_multipliers: number[];
  multipliers: {
    felyne_temper: number;
    power_coating: number;
    critical: number;
    negative_critical: number;
    normal_up: number;
    pierce_up: number;
    pellet_up: number;
  };
  shots: BowShotArrows[];
}

/**
 * The skills on an arrow's power, as plain flags, named as the damage
 * page's buffs name them: Normal, Pierce and Pellet S Up (activations 55,
 * 56, 57), Felyne Temper (Kitchen skill 36) and Kitchen skill 18 (`aim`).
 */
export interface ArrowMods {
  normalUp?: boolean;
  pierceUp?: boolean;
  pelletUp?: boolean;
  temper?: boolean;
  aim?: boolean;
  /** The volley's affinity roll. */
  hit?: HitKind;
}

/** A bow's coatings, as the weapons' `coatings` name them; "none" loads none. */
export const BOW_COATINGS = ["power", "closerng", "poison", "paralysis", "sleep", "paint"] as const;
export type BowCoating = "none" | (typeof BOW_COATINGS)[number];
/** Coatings whose status (or paint) takes the element's place on the arrow (EU game_task 0x09B67BF8). */
const ELEMENTLESS_COATINGS: ReadonlySet<BowCoating> = new Set([
  "poison",
  "paralysis",
  "sleep",
  "paint",
]);

/** The distance stage an arrow flies through first: 1, the critical distance, with a Close Range Coating. */
export const CRITICAL_STAGE = 1;

/** Single-precision, as the game's floats. */
const f = Math.fround;
const byte = (v: number) => Math.min(255, Math.max(1, v));

/** The weapon's charge shots in order (Lv1 first), each with what it fires; null where the data has none. */
export function bowCharges(file: BowArrowsFile, w: Weapon): (BowShotArrows | null)[] {
  return (w.shots ?? []).map(
    (s) => file.shots.find((a) => a.type === s.name && a.level === Number(s.level)) ?? null,
  );
}

/**
 * The factor on an arrow's motion value: true attack / 100, × Felyne Temper,
 * × a Power Coating, × the charge level's multiplier (Lv1's raised by
 * `aim`), × a critical's or negative critical's, × the arrow kind's S Up,
 * each a float32 multiply (EU game_task 0x09B8E44C on).
 */
export function arrowFactor(
  file: BowArrowsFile,
  trueAttack: number,
  charge: number,
  kind: ArrowKind,
  mods: ArrowMods = {},
  coating: BowCoating = "none",
): number {
  const m = file.multipliers;
  let x = f(trueAttack / 100);
  if (mods.temper) x = f(x * f(m.felyne_temper));
  if (coating === "power") x = f(x * f(m.power_coating));
  const level =
    charge === 0 && mods.aim ? file.felyne_charge_multiplier : file.charge_multipliers[charge];
  x = f(x * f(level ?? 1));
  if (mods.hit === "critical") x = f(x * f(m.critical));
  if (mods.hit === "weak") x = f(x * f(m.negative_critical));
  if (kind === "rapid" && mods.normalUp) x = f(x * f(m.normal_up));
  if (kind === "pierce" && mods.pierceUp) x = f(x * f(m.pierce_up));
  if (kind === "scatter" && mods.pelletUp) x = f(x * f(m.pellet_up));
  return x;
}

/**
 * An arrow's power in a distance stage: trunc(MV × factor) held to 1–255,
 * then × the stage's multiplier, truncated and held to 1–255 (EU game_task
 * 0x09B8E628). A Close Range Coating starts the arrow in the critical stage.
 */
export function arrowPower(
  file: BowArrowsFile,
  motionValue: number,
  factor: number,
  stage: number,
  coating: BowCoating = "none",
): number {
  const base = byte(Math.trunc(f(motionValue * factor)));
  const s = coating === "closerng" && stage < CRITICAL_STAGE ? CRITICAL_STAGE : stage;
  return byte(Math.trunc(f(base * f(file.distance_multipliers[s] ?? 1))));
}

/**
 * An arrow's element: the hunter's (a tenth of the shown value, with
 * Element Attack Up and the Horn) × the charge level's multiplier,
 * truncated and held to 1–255; none under a status or Paint Coating.
 */
export function arrowElement(
  file: BowArrowsFile,
  value: number,
  charge: number,
  coating: BowCoating = "none",
): number {
  if (value <= 0 || ELEMENTLESS_COATINGS.has(coating)) return 0;
  return byte(Math.trunc(f(value * f(file.element_multipliers[charge] ?? 1))));
}

/** One hit of an arrow: trunc(power × shot hitzone / 100) plus trunc(element × its hitzone / 100). */
export function arrowHitDamage(
  power: number,
  element: { type: ShotElement; value: number } | null,
  zone: ShotHitzones,
): number {
  const raw = Math.trunc(f(power * f(zone.shot / 100)));
  if (!element || element.value <= 0) return raw;
  return raw + Math.trunc(f(element.value * f(zone[element.type] / 100)));
}

export interface ChargeDamageInput {
  trueAttack: number;
  /** The charge level, 0 for Lv1. */
  charge: number;
  shot: BowShotArrows;
  /** The weapon's element, after skills (a tenth of the shown value), or null. */
  element: { type: ShotElement; value: number } | null;
  zone: ShotHitzones;
  /** The distance stage the arrows hit in. */
  stage: number;
  mods?: ArrowMods;
  coating?: BowCoating;
  /** The quest's defense multiplier for the monster, on each hit. */
  defense?: number;
}

/** Each arrow of a charge shot: one hit's damage, and how many times a piercing arrow hits. */
export function chargeHits(file: BowArrowsFile, c: ChargeDamageInput) {
  const coating = c.coating ?? "none";
  const factor = arrowFactor(file, c.trueAttack, c.charge, c.shot.kind, c.mods, coating);
  const element = c.element && {
    type: c.element.type,
    value: arrowElement(file, c.element.value, c.charge, coating),
  };
  return c.shot.arrows.map((a) => ({
    damage: defended(
      arrowHitDamage(arrowPower(file, a.motion_value, factor, c.stage, coating), element, c.zone),
      c.defense ?? 1,
    ),
    hits: a.hits ?? 1,
  }));
}

/** A charge shot's damage: every arrow's on the one part, a piercing arrow's over all its hits. */
export const chargeDamage = (file: BowArrowsFile, c: ChargeDamageInput): number =>
  chargeHits(file, c).reduce((sum, a) => sum + a.damage * a.hits, 0);
