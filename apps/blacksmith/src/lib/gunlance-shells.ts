/**
 * The Gunlance's shells: Fire (○) and Wyvern's Fire, rows of its damage
 * table. Pure, for client components. How the game works them out is a
 * static read of the EU disc's code (packages/mhfu-extract
 * `tables/shells.ts`), not checked in game: their power is dealt as it is,
 * whatever the attack, the raw hitzone, sharpness or affinity, and their
 * fire goes through the part's fire hitzone. Gunnery Master and King raise
 * the power (`GUNNERY` in ./damage-buffs).
 */
import { defended, elementHitDamage } from "./motion-values";
import type { ShellingInfo } from "./types";

/** A shell's power and fire (data/mhfu/motion-values.json `gunlance_shells`). */
export interface ShellValue {
  power: number;
  fire: number;
  /** How many times it hits, when more than once. */
  hits?: number;
}

/** data/mhfu/motion-values.json `gunlance_shells`; public/data/gunlance-shells.json. */
export interface GunlanceShellsFile {
  /** Shots fired in a sharpness colour below `low_sharpness_below` deal this times their power and fire. */
  low_sharpness_multiplier: number;
  low_sharpness_below: number;
  shots: ({ type: string; level: number } & ShellValue)[];
  /** The same for every shelling type. */
  wyvern_fire: ({ level: number } & ShellValue)[];
}

/** A weapon's shot and Wyvern's Fire, by its shelling; null for any it has no entry for. */
export function weaponShells(file: GunlanceShellsFile, shelling: ShellingInfo) {
  const level = Number(shelling.level);
  return {
    shot: file.shots.find((s) => s.type === shelling.type && s.level === level) ?? null,
    wyvernFire: file.wyvern_fire.find((s) => s.level === level) ?? null,
  };
}

const f = Math.fround;
const times = (n: number, by: number) => (by === 1 ? n : Math.trunc(f(n * f(by))));

/**
 * A shell's power per hit as the game deals it: × `gunnery` (Gunnery
 * Master's or King's), then × the low-sharpness multiplier where `low`,
 * each truncated.
 */
export function shellPower(shell: ShellValue, { low = 1, gunnery = 1 } = {}): number {
  return times(times(shell.power, gunnery), low);
}

/**
 * A shell's damage on a part: per hit, its power (× `gunnery`, Gunnery
 * Master's or King's, truncated) plus trunc(fire × the part's fire hitzone
 * / 100), both then × the low-sharpness multiplier and truncated where
 * `low` (a shot in red or orange sharpness), times the quest's defense,
 * summed over its hits: the power's share and the fire's.
 */
export function shellDamage(
  shell: ShellValue,
  {
    fireHitzone,
    low = 1,
    gunnery = 1,
    defense = 1,
  }: { fireHitzone: number; low?: number; gunnery?: number; defense?: number },
): { raw: number; element: number } {
  const power = shellPower(shell, { low, gunnery });
  const fire = elementHitDamage(times(shell.fire, low), fireHitzone, 1);
  const total = defended(power + fire, defense);
  const rawPart = Math.min(defended(power, defense), total);
  const hits = shell.hits ?? 1;
  return { raw: hits * rawPart, element: hits * (total - rawPart) };
}
