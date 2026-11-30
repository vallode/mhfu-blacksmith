import assert from "node:assert/strict";
import { test } from "node:test";
import {
  shellDamage,
  shellPower,
  weaponShells,
  type GunlanceShellsFile,
} from "../src/lib/gunlance-shells";

const FILE: GunlanceShellsFile = {
  low_sharpness_multiplier: 0.75,
  low_sharpness_below: 2,
  shots: [
    { type: "Normal", level: 1, power: 12, fire: 4 },
    { type: "Long", level: 3, power: 28, fire: 14 },
  ],
  wyvern_fire: [
    { level: 1, power: 30, fire: 10, hits: 4 },
    { level: 3, power: 42, fire: 14, hits: 4 },
  ],
};

test("a weapon's shot is its shelling type and level's, Wyvern's Fire its level's", () => {
  const own = weaponShells(FILE, { type: "Long", level: "3" as unknown as number });
  assert.deepEqual(own.shot, FILE.shots[1]);
  assert.deepEqual(own.wyvernFire, FILE.wyvern_fire[1]);
  assert.equal(weaponShells(FILE, { type: "Spread", level: 3 }).shot, null);
});

test("shells deal their power as it is, plus fire on the fire hitzone", () => {
  // 28 + trunc(14 × 30 / 100) = 28 + 4.
  assert.deepEqual(shellDamage(FILE.shots[1]!, { fireHitzone: 30 }), { raw: 28, element: 4 });
  // Wyvern's Fire: 4 hits of 30 + trunc(10 × 25 / 100).
  assert.deepEqual(shellDamage(FILE.wyvern_fire[0]!, { fireHitzone: 25 }), {
    raw: 120,
    element: 8,
  });
});

test("in red or orange sharpness a shot's power and fire each take × 0.75, truncated", () => {
  // trunc(12 × 0.75) = 9; trunc(4 × 0.75) = 3, then trunc(3 × 100 / 100).
  assert.deepEqual(shellDamage(FILE.shots[0]!, { fireHitzone: 100, low: 0.75 }), {
    raw: 9,
    element: 3,
  });
});

test("Gunnery raises a shell's power, before the low-sharpness cut, and not its fire", () => {
  // trunc(12 × 1.1) = 13; at red trunc(13 × 0.75) = 9, fire trunc(4 × 0.75) = 3.
  assert.deepEqual(shellDamage(FILE.shots[0]!, { fireHitzone: 100, gunnery: 1.1 }), {
    raw: 13,
    element: 4,
  });
  assert.deepEqual(shellDamage(FILE.shots[0]!, { fireHitzone: 100, gunnery: 1.1, low: 0.75 }), {
    raw: 9,
    element: 3,
  });
  // Wyvern's Fire with Gunnery King: 4 × trunc(30 × 1.2) = 4 × 36.
  assert.deepEqual(shellDamage(FILE.wyvern_fire[0]!, { fireHitzone: 0, gunnery: 1.2 }), {
    raw: 144,
    element: 0,
  });
});

test("a shell's power per hit, as the MV column shows it, takes Gunnery then the low-sharpness cut", () => {
  const normal1 = { power: 12, fire: 4 };
  assert.equal(shellPower(normal1), 12);
  assert.equal(shellPower(normal1, { gunnery: 1.1 }), 13);
  assert.equal(shellPower(normal1, { gunnery: 1.1, low: 0.75 }), 9);
});
