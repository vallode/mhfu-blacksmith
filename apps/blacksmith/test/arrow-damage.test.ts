import assert from "node:assert/strict";
import { test } from "node:test";
import { readData } from "game-data";
import {
  arrowElement,
  arrowFactor,
  arrowHitDamage,
  arrowPower,
  bowCharges,
  chargeDamage,
  chargeHits,
  type BowShotArrows,
} from "../src/lib/arrows";
import type { MotionValuesFile } from "../src/lib/motion-values";
import { DATA_DIR } from "../src/lib/paths";
import type { Weapon } from "../src/lib/types";

// The checked-in data is the EU disc's, which has them.
const FILE = readData<MotionValuesFile>(DATA_DIR, "motion-values.json").bow_arrows!;
const shot = (type: string, level: number) =>
  FILE.shots.find((s) => s.type === type && s.level === level)!;
const ZONE = { shot: 45, fire: 20, water: 10, thunder: 25, ice: 0, dragon: 5 };

test("the data has every charge ID's arrows and the EU disc's multipliers", () => {
  assert.equal(FILE.shots.length, 15);
  assert.deepEqual(FILE.charge_multipliers, [0.4, 1, 1.5, 1.7]);
  assert.deepEqual(
    shot("Rapd", 3).arrows.map((a) => a.motion_value),
    [12, 4, 3],
  );
  assert.deepEqual(shot("Prce", 1).arrows, [{ motion_value: 6, hits: 3 }]);
  assert.equal(shot("Sctr", 2).kind, "scatter");
});

test("a bow's charge levels look up their shots", () => {
  const bow: Weapon = {
    name: "Hunter's Bow I",
    slug: "hunter-s-bow-i",
    type: "bow",
    shots: [
      { name: "Rapd", level: 1 },
      { name: "Sctr", level: 2 },
    ],
  };
  const charges = bowCharges(FILE, bow);
  assert.equal(charges[0], shot("Rapd", 1));
  assert.equal(charges[1], shot("Sctr", 2));
});

test("the factor takes the charge level, Temper, the Power Coating and the kind's S Up", () => {
  const f = Math.fround;
  assert.equal(arrowFactor(FILE, 200, 2, "rapid"), f(f(2) * f(1.5)));
  // Lv1 is × 0.4, or × 0.5 with Kitchen skill 18; Lv2 isn't raised by it.
  assert.equal(arrowFactor(FILE, 100, 0, "rapid"), f(0.4));
  assert.equal(arrowFactor(FILE, 100, 0, "rapid", { aim: true }), f(0.5));
  assert.equal(arrowFactor(FILE, 100, 1, "rapid", { aim: true }), 1);
  assert.equal(arrowFactor(FILE, 100, 1, "rapid", { temper: true }), f(1.05));
  assert.equal(arrowFactor(FILE, 100, 1, "scatter", {}, "power"), 1.5);
  // Each S Up only on its kind.
  assert.equal(arrowFactor(FILE, 100, 1, "rapid", { normalUp: true }), f(1.1));
  assert.equal(arrowFactor(FILE, 100, 1, "scatter", { normalUp: true, pierceUp: true }), 1);
  assert.equal(arrowFactor(FILE, 100, 1, "scatter", { pelletUp: true }), f(1.3));
  assert.equal(arrowFactor(FILE, 100, 1, "pierce", { pierceUp: true }), f(1.1));
  // A critical or negative one, after the charge level.
  assert.equal(arrowFactor(FILE, 200, 2, "rapid", { hit: "critical" }), f(f(3) * f(1.25)));
  assert.equal(arrowFactor(FILE, 200, 2, "rapid", { hit: "weak" }), f(f(3) * f(0.75)));
});

test("power is truncated and held to 1–255, then scaled by the distance stage", () => {
  const factor = arrowFactor(FILE, 200, 2, "rapid"); // 3
  assert.equal(arrowPower(FILE, 12, factor, 0), 36);
  assert.equal(arrowPower(FILE, 12, factor, 1), 54); // critical distance
  assert.equal(arrowPower(FILE, 12, factor, 3), 28); // 28.8
  assert.equal(arrowPower(FILE, 12, factor, 4), 18);
  assert.equal(arrowPower(FILE, 1, 0.1, 4), 1);
  assert.equal(arrowPower(FILE, 120, 3, 1), 255);
  // A Close Range Coating starts the arrow at the critical distance.
  assert.equal(arrowPower(FILE, 12, factor, 0, "closerng"), 54);
  assert.equal(arrowPower(FILE, 12, factor, 3, "closerng"), 28);
});

test("the element is scaled by the charge level, and status coatings take its place", () => {
  assert.equal(arrowElement(FILE, 30, 0), 21);
  assert.equal(arrowElement(FILE, 30, 1), 25); // 25.5
  assert.equal(arrowElement(FILE, 30, 3), 33); // 33.75
  assert.equal(arrowElement(FILE, 30, 3, "power"), 33);
  assert.equal(arrowElement(FILE, 30, 3, "poison"), 0);
  assert.equal(arrowElement(FILE, 30, 3, "paint"), 0);
  assert.equal(arrowElement(FILE, 0, 3), 0);
});

test("a hit is its power on the shot hitzone plus its element, with no bowgun multiplier", () => {
  assert.equal(arrowHitDamage(54, null, ZONE), 24); // 24.3
  assert.equal(arrowHitDamage(54, { type: "fire", value: 33 }, ZONE), 24 + 6); // 6.6
});

test("a charge shot sums its arrows, a piercing arrow over its hits, each defended", () => {
  const rapid3: BowShotArrows = shot("Rapd", 3);
  const base = { trueAttack: 200, charge: 2, element: null, zone: ZONE, stage: 1 };
  // × 3 then × 1.5: 54, 18, 13 power; 24 + 8 + 5 on 45.
  assert.equal(chargeDamage(FILE, { ...base, shot: rapid3 }), 37);
  assert.equal(chargeDamage(FILE, { ...base, shot: rapid3, defense: 0.5 }), 12 + 4 + 2);
  // Pierce Lv1: 6 × 3 = 18 → 27 power, 12 a hit, three hits.
  assert.equal(chargeDamage(FILE, { ...base, shot: shot("Prce", 1) }), 36);
  assert.deepEqual(chargeHits(FILE, { ...base, shot: shot("Prce", 1) }), [{ damage: 12, hits: 3 }]);
  // Every arrow carries the element.
  const fire = { ...base, shot: rapid3, element: { type: "fire" as const, value: 30 } };
  // Lv3 × 1: 30 fire on 20, 6 an arrow.
  assert.equal(chargeDamage(FILE, fire), 37 + 3 * 6);
});
