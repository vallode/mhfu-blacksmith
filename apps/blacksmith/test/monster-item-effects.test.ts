/** The bundles' form of a monster's item effects (lib/monster-item-effects). */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeItemEffects,
  encodeItemEffects,
  itemEffectRows,
} from "../src/lib/monster-item-effects";
import type { MonsterItemEffects } from "../src/lib/types";

const cases: MonsterItemEffects[] = [
  {
    pitfall_trap: { duration: 520, unnoticed: 832, enraged: 312 },
    shock_trap: 240,
    flash_bomb: { duration: 900 },
    sonic_bomb: null,
    meat: { buildup: 200 },
  },
  {
    pitfall_trap: null,
    shock_trap: 300,
    flash_bomb: { duration: 900, except_burrowed: true },
    sonic_bomb: { only: "burrowed", duration: 208 },
    meat: null,
  },
  { pitfall_trap: null, shock_trap: null, flash_bomb: null, sonic_bomb: null, meat: null },
  {
    pitfall_trap: { stumbles: true },
    shock_trap: 450,
    flash_bomb: null,
    sonic_bomb: {},
    meat: { buildup: 200, in_combat: true },
  },
  {
    pitfall_trap: { duration: 624, escapes: "calm" },
    shock_trap: 450,
    flash_bomb: { duration: 450 },
    sonic_bomb: { only: "some_moves" },
    meat: null,
  },
  {
    pitfall_trap: { duration: 312, escapes: "enraged" },
    shock_trap: 600,
    flash_bomb: null,
    sonic_bomb: null,
    meat: null,
  },
];

test("item effects survive the bundles' compact form", () => {
  for (const e of cases) assert.deepEqual(decodeItemEffects(encodeItemEffects(e)), e);
});

test("itemEffectRows lists the Pitfall Trap, Shock Trap, Flash Bomb and Sonic Bomb", () => {
  assert.deepEqual(itemEffectRows(cases[0]!)[0], {
    key: "pitfall_trap",
    ticks: 520,
    unnoticedTicks: 832,
    enragedTicks: 312,
  });
  assert.deepEqual(itemEffectRows(cases[3]!)[0], { key: "pitfall_trap", stumbles: true });
  assert.deepEqual(itemEffectRows(cases[4]!)[0], {
    key: "pitfall_trap",
    ticks: 624,
    escapes: "calm",
  });
  assert.deepEqual(itemEffectRows(cases[1]!), [
    { key: "pitfall_trap", immune: true },
    { key: "shock_trap", ticks: 300 },
    { key: "flash_bomb", ticks: 900, exceptBurrowed: true },
    { key: "sonic_bomb", ticks: 208, only: "burrowed" },
  ]);
  assert.deepEqual(itemEffectRows(cases[2]!), [
    { key: "pitfall_trap", immune: true },
    { key: "shock_trap", immune: true },
    { key: "flash_bomb", immune: true },
    { key: "sonic_bomb", immune: true },
  ]);
  // Affected with no set time: neither immune nor timed.
  assert.deepEqual(itemEffectRows(cases[3]!)[3], { key: "sonic_bomb" });
});
