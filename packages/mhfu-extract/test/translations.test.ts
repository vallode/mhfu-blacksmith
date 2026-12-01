/**
 * Names in the EU disc's other languages (strings/translations.ts), read by
 * the same table and index as the English ones.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MessageTable } from "../src/strings/messages.js";
import { translatedNames, TranslationError } from "../src/strings/translations.js";

const table = (strings: string[]): MessageTable => ({
  offset: 0,
  strings: strings.map((s) => ({ offset: 0, bytes: Buffer.from(s) })),
});

/** Tables 0-15; table 0 holds skill tree names from index 806. */
const file = (name: (table: number, index: number) => string): MessageTable[] =>
  Array.from({ length: 16 }, (_, t) =>
    table(Array.from({ length: t === 0 ? 906 : 4 }, (_, i) => name(t, i))),
  );

const english = file((t, i) => (i === 3 ? "dummy" : `en ${t} ${i}`));
/** Index 2 reads as in English; the rest differs. */
const spanish = file((t, i) => (i === 2 ? `en ${t} ${i}` : `es ${t} ${i} `));

test("translatedNames reads each table by ID, leaving out unnamed and English ones", () => {
  const names = translatedNames(english, spanish);
  // ID 0 is "Nothing equipped."; 2 is spelled as in English; the disc names nothing at 3.
  assert.deepEqual(names.ItemID, [null, "es 1 1", null, null]);
  assert.deepEqual(names.WepBMID, [null, "es 3 1", null, null]);
  assert.deepEqual(names.LegArmorID, [null, "es 15 1", null, null]);
  assert.equal(names.SkillID!.length, 100);
  assert.equal(names.SkillID![36], "es 0 842");
});

test("translatedNames refuses files whose tables don't line up", () => {
  assert.throws(() => translatedNames(english, spanish.slice(0, 4)), TranslationError);
  const shifted = [...spanish];
  shifted[1] = table(["one", "more", "than", "English", "has"]);
  assert.throws(() => translatedNames(english, shifted), /table 1 has 5 strings, English 4/);
});
