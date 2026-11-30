/**
 * A monster's attacks for its Attacks tab, from the attack file next to its
 * model (`/models/monsters/emNN.attacks.json`, packages/mhfu-extract
 * `monsters/attacks.ts`). The file has one entry per attack object a motion
 * makes; the tab lists each motion once per set of numbers, with how many
 * of its hits share them. Motions are numbered as the 3D viewer's Attacks
 * list numbers them: by their place among the model's motions that attack.
 */
import type { MonsterAttack } from "./models";

export interface AttackRow {
  /** The motion's slot (`MotionClip.slot`). */
  slot: number;
  /**
   * The motion's number in the 3D viewer's Attacks list, from 1; absent
   * when the model has no such motion, so the viewer can't show it.
   */
  attack?: number;
  /** Hits in the motion with these numbers. */
  hits: number;
  damage: number;
  stun: number;
  guard?: number;
  element?: string;
  statuses?: string[];
  statusValue?: number;
}

const key = (a: MonsterAttack) =>
  JSON.stringify([
    a.slot,
    a.power,
    a.stun,
    a.guard ?? null,
    a.element ?? null,
    a.statuses ?? [],
    a.statusValue ?? 0,
  ]);

/**
 * Each attacking motion's number in the 3D viewer's Attacks list: its place
 * among the model's motions (`motions`, the attack file's) that attack. With
 * no `motions` (an older file), every attack's motion counts, in slot order.
 */
export function attackNumbers(
  attacks: readonly MonsterAttack[],
  motions?: readonly number[] | null,
): Map<number, number> {
  const attacking = new Set(attacks.map((a) => a.slot));
  const listed = (motions ?? [...attacking].sort((a, b) => a - b)).filter((slot) =>
    attacking.has(slot),
  );
  return new Map(listed.map((slot, i) => [slot, i + 1]));
}

/**
 * One row per motion and set of numbers, in the 3D viewer's Attacks list
 * order (motions it can't show last, by slot), the hardest hit first
 * within a motion.
 */
export function attackRows(
  attacks: readonly MonsterAttack[],
  motions?: readonly number[] | null,
): AttackRow[] {
  const numbers = attackNumbers(attacks, motions);
  const rows = new Map<string, AttackRow>();
  for (const a of attacks) {
    const k = key(a);
    const row = rows.get(k);
    if (row) {
      row.hits++;
      continue;
    }
    const next: AttackRow = { slot: a.slot, hits: 1, damage: a.power, stun: a.stun };
    const attack = numbers.get(a.slot);
    if (attack !== undefined) next.attack = attack;
    if (a.guard !== undefined) next.guard = a.guard;
    if (a.element) next.element = a.element;
    if (a.statuses?.length) {
      next.statuses = a.statuses;
      next.statusValue = a.statusValue ?? 0;
    }
    rows.set(k, next);
  }
  const order = (r: AttackRow) => r.attack ?? Infinity;
  return [...rows.values()].sort(
    (a, b) => order(a) - order(b) || a.slot - b.slot || b.damage - a.damage,
  );
}
