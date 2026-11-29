/**
 * A monster's roar, wind and tremor (lib/monster-effects.ts): the skill that
 * stops each, and their compact form in the bundles.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeEffects, encodeEffects, monsterEffects } from "../src/lib/monster-effects";

test("monsterEffects lists roar, wind and tremor with the skill that stops each", () => {
  assert.deepEqual(monsterEffects({ roar: "large", wind: "dragon", tremor: true }), [
    { effect: "roar", level: "large", skill: "High Grade Earplug" },
    { effect: "wind", level: "dragon", skill: "Dragon Wind Breaker" },
    { effect: "tremor", level: "yes", skill: "Quake Resistance" },
  ]);
  assert.deepEqual(monsterEffects({ roar: "small" }), [
    { effect: "roar", level: "small", skill: "Earplug" },
  ]);
  assert.deepEqual(monsterEffects({}), []);
});

test("encodeEffects and decodeEffects round-trip every combination", () => {
  assert.equal(encodeEffects({}), null);
  for (const roar of [undefined, "small", "large"] as const)
    for (const wind of [undefined, "weak", "strong", "dragon"] as const)
      for (const tremor of [undefined, true] as const) {
        const monster = {
          ...(roar ? { roar } : {}),
          ...(wind ? { wind } : {}),
          ...(tremor ? { tremor } : {}),
        };
        const compact = encodeEffects(monster);
        assert.deepEqual(compact ? decodeEffects(compact) : {}, monster);
      }
});
