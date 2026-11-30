import assert from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader } from "../src/binary/reader.js";
import { emitKitchen } from "../src/emit/kitchen.js";
import type { MessageTable } from "../src/strings/messages.js";
import {
  CATEGORY_ENTRY,
  INGREDIENT_ENTRY,
  KITCHEN_SKILL_COUNT,
  KITCHEN_SKILL_ENTRY,
  KitchenTextError,
  readKitchenText,
  CHEF_NAME_COUNT,
  CHEF_NAME_ENTRY,
  TASTE_ENTRY,
} from "../src/strings/kitchen.js";
import {
  AFFINITY_CHANCES_EU,
  CATEGORIES_EU,
  CHEF_TYPE_COUNT,
  CHEF_TYPE_SIZE,
  CHEF_TYPES_EU,
  LEVEL_MULTIPLIERS_EU,
  LEVEL_XP_EU,
  MEAL_PRICES_EU,
  MEAL_SIZE,
  MEALS_EU,
  MENU_SIZES_EU,
  PAIR_COUNT,
  PAIRS,
  PATTERN_COUNT,
  readKitchenTables,
  SKILL_PATTERNS_EU,
  TASTE_COUNT,
} from "../src/tables/kitchen.js";

/** The first tier's categories, as on the EU disc; the test repeats it for every tier. */
const TIER = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 5, 5, 6];

/** A `game_sub.ovl` body with the kitchen's tables at the EU offsets, `shift` bytes on. */
function gameSub(shift = 0, edit?: (buf: Buffer, at: (eu: number) => number) => void): Buffer {
  const at = (eu: number) => eu + shift;
  const buf = Buffer.alloc(LEVEL_MULTIPLIERS_EU + 0x100 + shift);
  for (let t = 0; t < 5; t++)
    TIER.forEach((c, i) => buf.writeUInt8(c, at(CATEGORIES_EU) + t * 16 + i));
  for (let t = 0; t < 5; t++)
    for (let p = 0; p < PAIR_COUNT; p++) {
      const row = at(MEALS_EU) + (t * PAIR_COUNT + p) * MEAL_SIZE;
      // Health + (tier + 1) * 10 on the same category twice, Stamina -25 otherwise.
      const [a, b] = PAIRS[p]!;
      buf.writeUInt8(a === b ? 3 : 4, row);
      buf.writeInt8(a === b ? (t + 1) * 10 : -25, row + 1);
      buf.writeUInt16LE(p % TASTE_COUNT, row + 4);
    }
  [0, 50, 100, 200, 400].forEach((v, i) => buf.writeUInt16LE(v, at(MEAL_PRICES_EU) + i * 2));
  [5, 6, 8, 9, 10, 12, 13, 14, 16].forEach((v, i) => buf.writeUInt8(v, at(MENU_SIZES_EU) + i));
  [0, 50, 150, 250, 400, 600, 850, 1100, 1400].forEach((v, i) =>
    buf.writeUInt16LE(v, at(LEVEL_XP_EU) + i * 2),
  );
  [100, 110, 120, 130, 150, 160, 170, 180, 200].forEach((v, i) =>
    buf.writeUInt16LE(v, at(LEVEL_MULTIPLIERS_EU) + i * 2),
  );
  [0, 8, 15, 18, 20, 23, 25].forEach((v, i) =>
    buf.writeUInt16LE(v, at(AFFINITY_CHANCES_EU) + i * 2),
  );
  for (let t = 0; t < CHEF_TYPE_COUNT; t++)
    buf.writeUInt8(3, at(CHEF_TYPES_EU) + t * CHEF_TYPE_SIZE + (t % 7));
  for (let p = 0; p < PATTERN_COUNT; p++)
    [30, 35, 35].forEach((v, i) => buf.writeUInt8(v, at(SKILL_PATTERNS_EU) + p * 3 + i));
  edit?.(buf, at);
  return buf;
}

test("the kitchen's tables read at the EU offsets", () => {
  const t = readKitchenTables(new BinaryReader(gameSub()));
  assert.ok(t);
  assert.equal(t.offset, CATEGORIES_EU);
  assert.deepEqual(t.categories.slice(0, 16), TIER);
  assert.equal(t.meals.length, 5);
  assert.deepEqual(t.meals[4]![0], {
    categories: [0, 0],
    effects: [{ stat: "health", value: 50 }],
    taste: 0,
  });
  assert.deepEqual(t.meals[0]![1]!.effects, [{ stat: "stamina", value: -25 }]);
  assert.deepEqual(t.meals[0]![27]!.categories, [6, 6]);
  assert.deepEqual(t.prices, [0, 50, 100, 200, 400]);
  assert.deepEqual(t.chefTypes[8], [0, 3, 0, 0, 0, 0, 0]);
  assert.deepEqual(t.skillPatterns[14], [30, 35, 35]);
});

test("the tables are found by the categories' shape when they've moved", () => {
  const t = readKitchenTables(new BinaryReader(gameSub(0x40)));
  assert.equal(t?.offset, CATEGORIES_EU + 0x40);
});

test("tables that don't fit their shape aren't the kitchen's", () => {
  const bad = [
    // A stat past Ice resistance.
    (buf: Buffer, at: (eu: number) => number) => buf.writeUInt8(10, at(MEALS_EU)),
    // A taste line the text doesn't have.
    (buf: Buffer, at: (eu: number) => number) => buf.writeUInt16LE(TASTE_COUNT, at(MEALS_EU) + 4),
    // A pick pattern that doesn't add up to 100.
    (buf: Buffer, at: (eu: number) => number) => buf.writeUInt8(31, at(SKILL_PATTERNS_EU)),
    // A chef type with no affinity at all.
    (buf: Buffer, at: (eu: number) => number) => buf.writeUInt8(0, at(CHEF_TYPES_EU)),
  ];
  for (const edit of bad) assert.equal(readKitchenTables(new BinaryReader(gameSub(0, edit))), null);
});

/** A table with `texts` at their entries, and filler elsewhere. */
function table(texts: Record<number, string[]>, length: number): MessageTable {
  const strings = Array.from({ length }, () => ({ offset: 0, bytes: Buffer.from("filler") }));
  for (const [first, run] of Object.entries(texts))
    run.forEach((t, i) => (strings[Number(first) + i] = { offset: 0, bytes: Buffer.from(t) }));
  return { offset: 0, strings };
}
/** A message file with these as table 0 (and table 3). */
function messages(
  texts: Record<number, string[]>,
  length: number,
  article?: Record<number, string[]>,
): MessageTable[] {
  const empty = table({}, 0);
  return article
    ? [table(texts, length), empty, empty, table(article, 700)]
    : [table(texts, length)];
}

// Skills 1 and 2 are a [Hi] and [Lo] pair; skill 3 has no paragraph.
const skillName = (i: number) =>
  i < 2
    ? `FelyneSkill[${i ? "Lo" : "Hi"}]`
    : `Felyne ${String.fromCharCode(65 + (i % 26))}x${"y".repeat(i)}`;
const skillFile = messages(
  {
    [KITCHEN_SKILL_ENTRY]: [
      "No Kitchen Skills",
      ...Array.from({ length: KITCHEN_SKILL_COUNT }, (_, i) => skillName(i)),
    ],
  },
  1200,
);
const paragraphs = [
  // Headers end their line, as in the game.
  "-Felyne Skill-\nBoth of\nthem.",
  ...Array.from(
    { length: KITCHEN_SKILL_COUNT - 3 },
    (_, i) => `-${skillName(i + 3)}- Text ${i + 3}.`,
  ),
];
const textFile = messages(
  {
    [INGREDIENT_ENTRY]: Array.from({ length: 80 }, (_, i) => `Food ${i}`),
    [TASTE_ENTRY]: Array.from({ length: TASTE_COUNT }, (_, i) => `Taste\n${i}`),
    [CHEF_NAME_ENTRY]: Array.from({ length: CHEF_NAME_COUNT }, (_, i) => `Cat ${i}`),
    [CATEGORY_ENTRY]: ["Meat", "Vegetble", "Fish", "Bran", "Fruit", "Milk", "Drink"],
  },
  900,
  { 570: ["About them"], 572: paragraphs },
);

test("the kitchen's text is read from its runs, one line each", () => {
  const text = readKitchenText(skillFile, textFile);
  assert.equal(text.skills[0], "FelyneSkill[Hi]");
  assert.equal(text.skills.length, KITCHEN_SKILL_COUNT);
  assert.equal(text.ingredients[79], "Food 79");
  assert.equal(text.tastes[3], "Taste 3");
  assert.equal(text.categories[6], "Drink");
  assert.equal(text.chefNames[191], "Cat 191");
  // The skill run must start at the no-skill line.
  const moved = messages({ [KITCHEN_SKILL_ENTRY]: ["Guts"] }, 1200);
  assert.throws(() => readKitchenText(moved, textFile), KitchenTextError);
  assert.throws(() => readKitchenText(skillFile, null), KitchenTextError);
});

test("each skill's description is its article paragraph, found by the header's name", () => {
  const text = readKitchenText(skillFile, textFile);
  // The pair shares one paragraph, without its header.
  assert.equal(text.descriptions[0], "Both of them.");
  assert.equal(text.descriptions[1], "Both of them.");
  assert.equal(text.descriptions[2], null);
  assert.equal(text.descriptions[3], "Text 3.");
  assert.deepEqual(text.descriptionEntries.slice(0, 4), [572, 572, null, 573]);
  // Another language reads the same entries, whatever its headers say.
  const other = messages(
    { [KITCHEN_SKILL_ENTRY]: ["Aucun talent", ...Array.from({ length: 49 }, () => "Talent")] },
    1200,
  );
  const translated = messages(
    {
      [INGREDIENT_ENTRY]: Array.from({ length: 80 }, () => "Plat"),
      [TASTE_ENTRY]: Array.from({ length: TASTE_COUNT }, () => "Goût"),
      [CHEF_NAME_ENTRY]: Array.from({ length: CHEF_NAME_COUNT }, () => "Chat"),
      [CATEGORY_ENTRY]: Array.from({ length: 7 }, () => "Viande"),
    },
    900,
    { 572: ["- Talent-Félin - Les deux.", ...paragraphs.slice(1).map(() => "-Autre- Texte.")] },
  );
  const fr = readKitchenText(other, translated, "fr", text.descriptionEntries);
  assert.equal(fr.descriptions[0], "Les deux.");
  assert.equal(fr.descriptions[2], null);
  assert.equal(fr.descriptions[3], "Texte.");
});

test("the named view numbers tiers by chefs and skills from 1", () => {
  const out = emitKitchen(
    readKitchenTables(new BinaryReader(gameSub()))!,
    readKitchenText(skillFile, textFile),
  );
  assert.deepEqual(out.ingredients[16], { id: 16, name: "Food 16", chefs: 2, category: 0 });
  assert.equal(out.tiers[2]!.chefs, 3);
  assert.equal(out.tiers[2]!.price, 100);
  assert.deepEqual(out.levels[8], { level: 9, xp: 1400, menu_size: 16, chance_multiplier: 200 });
  assert.deepEqual(out.skills[0], { id: 1, name: "FelyneSkill[Hi]", description: "Both of them." });
  assert.deepEqual(out.skills[2], { id: 3, name: skillName(2) });
  assert.deepEqual(out.chef_names[5], { id: 5, name: "Cat 5" });
  assert.deepEqual(out.tastes[0], { id: 0, text: "Taste 0" });
});
