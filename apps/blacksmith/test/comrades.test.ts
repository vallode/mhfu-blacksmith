import assert from "node:assert/strict";
import { test } from "node:test";
import { readData } from "game-data";
import {
  encodeComrades,
  mergeOutcomes,
  skillBonuses,
  type ComradesFile,
  type TrainingOutcome,
} from "../src/lib/comrades";
import { DATA_DIR } from "../src/lib/paths";

const file = readData<ComradesFile>(DATA_DIR, "comrades.json");

const outcome = (chance: number, gains: Partial<TrainingOutcome> = {}): TrainingOutcome => ({
  chance,
  attack: 0,
  defense: 0,
  xp: 0,
  fondness: 0,
  points: 0,
  ...gains,
});

test("mergeOutcomes sums outcomes that gain the same, keeping the first's place", () => {
  const merged = mergeOutcomes([
    outcome(65, { attack: 1, fondness: 5 }),
    outcome(20, { attack: 1, fondness: 5 }),
    outcome(15, { attack: 2, fondness: 5 }),
  ]);
  assert.deepEqual(
    merged.map((o) => [o.chance, o.attack]),
    [
      [85, 1],
      [15, 2],
    ],
  );
  // The input isn't changed.
  const input = [outcome(50, { xp: 10 }), outcome(50, { xp: 10 })];
  mergeOutcomes(input);
  assert.equal(input[0]!.chance, 50);
});

test("encodeComrades puts the regimens in the board's order, Rest last", () => {
  const { bundle } = encodeComrades(file, (id) => ({ name: `Monster ${id}` }));
  assert.deepEqual(
    bundle.training.map((t) => t.id),
    [1, 2, 3, 4, 5, 0],
  );
  assert.ok(bundle.training.find((t) => t.id === 4)?.cappedOutcomes);
  // Skills in the board's order: every skill once.
  assert.equal(new Set(bundle.skills.map((s) => s.id)).size, 36);
  assert.equal(bundle.skills[0]!.name, "Flute");
});

test("encodeComrades reports each unknown monster once", () => {
  const { bundle, unresolved } = encodeComrades(file, (id) =>
    id === 30 ? { name: "Ioprey", href: "/monsters/bird-wyvern/ioprey/" } : undefined,
  );
  assert.deepEqual(bundle.monsters, {
    30: { name: "Ioprey", href: "/monsters/bird-wyvern/ioprey/" },
  });
  assert.equal(new Set(unresolved).size, unresolved.length);
  assert.ok(!unresolved.includes(30));
});

test("skillBonuses gives In a Corner's attack and defence", () => {
  assert.deepEqual(skillBonuses(32), [
    { stat: "attack", amount: 50 },
    { stat: "defense", amount: 50 },
  ]);
  assert.deepEqual(skillBonuses(0), []);
});
