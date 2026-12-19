/**
 * Compact armor bundle decoding (lib/schema.ts): max defence on items and
 * tree rows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeArmor, decodeTreeNode, type Dictionaries } from "../src/lib/schema";

const dict = { strings: ["Male/Female"], material_ids: [] } as unknown as Dictionaries;

test("decodeArmor reads both max defences", () => {
  const piece = decodeArmor(
    dict,
    { n: "Hunter's Helm S", s: "h", rk: 1, d: 38, md: 108, mp: 52 },
    "helmet",
  );
  assert.equal(piece.defence, 38);
  assert.equal(piece.max_defence, 108);
  assert.equal(piece.max_defence_pre_ukanlos, 52);
});

test("decodeArmor leaves max defence unset when the bundle has none", () => {
  const piece = decodeArmor(dict, { n: "Old", s: "o", rk: 0, d: 5 }, "helmet");
  assert.equal(piece.max_defence, undefined);
  assert.equal(piece.max_defence_pre_ukanlos, undefined);
});

test("decodeTreeNode carries an armor row's max defence to its children", () => {
  const node = decodeTreeNode({ s: "a", n: "A", d: 110, k: [{ s: "b", n: "B", d: 60 }] }, "helmet");
  assert.equal(node.max_defence, 110);
  assert.equal(node.children?.[0]?.max_defence, 60);
});

test("decodeArmor names the key materials that list a piece in the smithy", () => {
  const material_ids = ["Azure Rthlos Shl", "Lg Monster Bone"];
  const d = {
    ...dict,
    material_ids,
    materials: {},
    types: [],
    colors: [],
  } as unknown as Dictionaries;
  const at = (ky?: number[]) =>
    decodeArmor(
      d,
      {
        n: "R",
        s: "r",
        rk: 0,
        cm: [
          [0, 3],
          [1, 2],
        ],
        ky,
      },
      "leggings",
    ).smithy_keys;
  // Left out of the bundle, it's the first material, as most pieces' is.
  assert.deepEqual(at(), ["Azure Rthlos Shl"]);
  assert.deepEqual(at([0, 1]), ["Azure Rthlos Shl", "Lg Monster Bone"]);
  // A piece the smithy always lists has none.
  assert.equal(at([]), undefined);
  // An index past the recipe, or a material the dictionary doesn't name, is left out.
  assert.deepEqual(at([0, 5]), ["Azure Rthlos Shl"]);
  const unnamed = decodeArmor(d, { n: "R", s: "r", rk: 0, cm: [[9, 1]] }, "leggings");
  assert.equal(unnamed.smithy_keys, undefined);
});

test("decodeArmor gives no smithy keys to a piece without a recipe", () => {
  assert.equal(decodeArmor(dict, { n: "Old", s: "o", rk: 0 }, "helmet").smithy_keys, undefined);
});
