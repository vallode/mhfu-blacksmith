/** The Attacks tab's rows from a monster's attack file. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MonsterAttack } from "../src/lib/models";
import { attackNumbers, attackRows } from "../src/lib/monster-attacks";

const hit = (slot: number, power: number, more: Partial<MonsterAttack> = {}): MonsterAttack => ({
  slot,
  from: 0,
  to: 10,
  power,
  reaction: 1,
  stun: 0,
  capsules: [],
  ...more,
});

describe("attackRows", () => {
  test("one row per motion and set of numbers, motions in order, hardest hit first", () => {
    const rows = attackRows([
      hit(7, 10),
      hit(3, 20, { stun: 5, guard: 30 }),
      hit(3, 40, { guard: 30, element: "fire" }),
      hit(3, 20, { stun: 5, guard: 30, from: 40, to: 50 }),
      hit(3, 20, { guard: 30, statuses: ["poison"], statusValue: 25 }),
    ]);
    assert.deepEqual(rows, [
      { slot: 3, attack: 1, hits: 1, damage: 40, stun: 0, guard: 30, element: "fire" },
      { slot: 3, attack: 1, hits: 2, damage: 20, stun: 5, guard: 30 },
      {
        slot: 3,
        attack: 1,
        hits: 1,
        damage: 20,
        stun: 0,
        guard: 30,
        statuses: ["poison"],
        statusValue: 25,
      },
      { slot: 7, attack: 2, hits: 1, damage: 10, stun: 0 },
    ]);
  });

  test("numbered as the 3D viewer's Attacks list, motions the model lacks last and unnumbered", () => {
    // The model's motions 0-9 and 12, of which 3, 7 and 12 attack; 40 isn't in the model.
    const motions = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12];
    const rows = attackRows([hit(40, 50), hit(12, 10), hit(7, 20), hit(3, 30)], motions);
    assert.deepEqual(
      rows.map((r) => [r.slot, r.attack]),
      [
        [3, 1],
        [7, 2],
        [12, 3],
        [40, undefined],
      ],
    );
  });
});

describe("attackNumbers", () => {
  test("follows the model's motion order, or slot order without it", () => {
    const attacks = [hit(9, 1), hit(2, 1), hit(5, 1)];
    assert.deepEqual(
      [...attackNumbers(attacks, [9, 0, 2, 5])],
      [
        [9, 1],
        [2, 2],
        [5, 3],
      ],
    );
    assert.deepEqual(
      [...attackNumbers(attacks)],
      [
        [2, 1],
        [5, 2],
        [9, 3],
      ],
    );
  });
});
