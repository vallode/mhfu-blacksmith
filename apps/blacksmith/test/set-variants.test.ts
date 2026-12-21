/**
 * Near-duplicate results (lib/set-variants.ts): sets one piece away from a
 * better one fold under it, without changing the search's list.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { searchSets, type ArmorSet, type Piece } from "../src/lib/set-search";
import { differingPieces, groupVariants, membersOf, placeOf } from "../src/lib/set-variants";
import { loadShippedSetData } from "./helpers/set-data";

/** A set of five pieces by id, in slot order. */
const set = (...ids: number[]): Pick<ArmorSet, "pieces"> => ({
  pieces: ids.map((id) => ({ id }) as Piece),
});

describe("set variants", () => {
  test("differingPieces lists the slots whose pieces differ", () => {
    assert.deepEqual(differingPieces(set(1, 2, 3, 4, 5), set(1, 2, 3, 4, 5)), []);
    assert.deepEqual(differingPieces(set(1, 2, 3, 4, 5), set(1, 2, 9, 4, 5)), [2]);
    assert.deepEqual(differingPieces(set(1, 2, 3, 4, 5), set(9, 2, 3, 4, 8)), [0, 4]);
    // A slot one set has and the other doesn't counts as differing.
    assert.deepEqual(differingPieces(set(1, 2, 3, 4), set(1, 2, 3, 4, 5)), [4]);
  });

  test("no sets make no groups", () => {
    assert.deepEqual(groupVariants([]), []);
  });

  test("a set one piece from a leader joins its group", () => {
    assert.deepEqual(groupVariants([set(1, 2, 3, 4, 5), set(1, 2, 3, 4, 6)]), [
      { leader: 0, variants: [1] },
    ]);
  });

  test("a set two pieces from every leader leads its own group", () => {
    assert.deepEqual(groupVariants([set(1, 2, 3, 4, 5), set(1, 2, 3, 7, 6)]), [
      { leader: 0, variants: [] },
      { leader: 1, variants: [] },
    ]);
  });

  test("a set one piece from two leaders joins the better one", () => {
    const sets = [set(1, 2, 3, 4, 5), set(1, 2, 3, 7, 6), set(1, 2, 3, 4, 6)];
    assert.deepEqual(groupVariants(sets), [
      { leader: 0, variants: [2] },
      { leader: 1, variants: [] },
    ]);
  });

  test("a set one piece from a variant, but two from its leader, leads its own group", () => {
    // 1 is a variant of 0; 2 is one piece from 1 and two from 0.
    const sets = [set(1, 2, 3, 4, 5), set(1, 2, 3, 4, 6), set(1, 2, 3, 7, 6)];
    assert.deepEqual(groupVariants(sets), [
      { leader: 0, variants: [1] },
      { leader: 2, variants: [] },
    ]);
  });

  test("placeOf finds leaders and variants, and nothing for an index no group holds", () => {
    const groups = [
      { leader: 0, variants: [2, 3] },
      { leader: 1, variants: [] },
    ];
    assert.deepEqual(placeOf(groups, 0), { group: 0, member: 0 });
    assert.deepEqual(placeOf(groups, 3), { group: 0, member: 2 });
    assert.deepEqual(placeOf(groups, 1), { group: 1, member: 0 });
    assert.equal(placeOf(groups, 4), null);
    assert.deepEqual(membersOf(groups[0]), [0, 2, 3]);
  });

  test("on a real search: every set in one group, leaders in order, the list unchanged", () => {
    const { data } = loadShippedSetData();
    const result = searchSets(data, {
      skills: ["Attack Up (Large)", "Sharpness +1"],
      hunterType: "Blademaster",
      sex: "Male",
      weaponSlots: 2,
      allowBadSkills: false,
    });
    const before = result.sets.map((s) => s.pieces.map((p) => p.id).join());
    const groups = groupVariants(result.sets);
    assert.deepEqual(
      result.sets.map((s) => s.pieces.map((p) => p.id).join()),
      before,
      "grouping leaves the sets alone",
    );
    const all = groups.flatMap(membersOf).sort((a, b) => a - b);
    assert.deepEqual(
      all,
      result.sets.map((_, i) => i),
    );
    assert.equal(groups[0].leader, 0, "the best set leads the first group");
    for (let g = 1; g < groups.length; g++) assert.ok(groups[g].leader > groups[g - 1].leader);
    for (const g of groups) {
      for (const v of g.variants) {
        assert.ok(v > g.leader, "a variant ranks below its leader");
        assert.equal(differingPieces(result.sets[g.leader], result.sets[v]).length, 1);
      }
    }
    assert.ok(groups.length < result.sets.length, "some sets fold under others");
  });
});
