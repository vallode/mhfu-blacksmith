/**
 * Skills within reach (lib/skill-reach.ts), on the data the site ships:
 * what it reports agrees with full searches (lib/set-search.ts).
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  prepareSearch,
  SEARCH_ROUNDS,
  searchSets,
  TORSO_UP_TREE,
  type ArmorSet,
  type Piece,
  type SearchQuery,
} from "../src/lib/set-search";
import { VILLAGE_STAGES } from "../src/lib/quest-progress";
import { bonusSkills, reachableSkills, reachCandidates } from "../src/lib/skill-reach";
import { loadShippedSetData } from "./helpers/set-data";

const query = (skills: string[], extra: Partial<SearchQuery> = {}): SearchQuery => ({
  skills,
  hunterType: "Blademaster",
  sex: "Male",
  weaponSlots: 3,
  allowBadSkills: false,
  ...extra,
});

/** Does a full search find a set for `skills`? */
const hasSet = (q: SearchQuery, skills: string[]) =>
  searchSets(loadShippedSetData().data, { ...q, skills, limit: 1 }).sets.length > 0;

describe("skill reach", () => {
  test("a first-only search stops at a set that activates the skills", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Large)", "ESP"]);
    const result = prepareSearch(data, { ...q, limit: 5 }).run(SEARCH_ROUNDS - 1, {
      firstOnly: true,
    });
    assert.equal(result.sets.length, 1);
    assert.equal(result.timedOut, false);
    const names = result.sets[0].skills.map((s) => s.name);
    assert.ok(names.includes("Attack Up (Large)") && names.includes("ESP"));
    assert.ok(
      result.sets[0].skills.every((s) => s.threshold > 0),
      "no bad skill",
    );
  });

  test("agrees with full searches, level by level", () => {
    const { data } = loadShippedSetData();
    const q = query(["Evade +2", "Sharpness +1", "Attack Up (Small)"]);
    const reach = reachableSkills(data, q);
    assert.equal(reach.base, "ok");
    assert.ok(reach.trees.length > 0);
    const byTree = new Map(reach.trees.map((t) => [t.tree, t.skills]));
    for (const { tree, levels } of reachCandidates(data.trees, q.skills)) {
      const others = q.skills.filter((n) => !tree.skills.some((s) => s.name === n));
      const found = byTree.get(tree.tree) ?? [];
      assert.deepEqual(found, levels.slice(0, found.length), `${tree.tree}: weakest first`);
      for (const level of found) assert.ok(hasSet(q, [...others, level]), level);
      // The next level up has no set, or every level was within reach.
      const next = levels[found.length];
      if (next) assert.ok(!hasSet(q, [...others, next]), `${next} should be out of reach`);
    }
  });

  test("raises a wanted skill when a set has the stronger level", () => {
    const { data } = loadShippedSetData();
    const reach = reachableSkills(data, query(["Attack Up (Small)"]));
    const attack = reach.trees.find((t) => t.skills.includes("Attack Up (Medium)"));
    assert.ok(attack, "Attack Up (Medium) is within reach of Attack Up (Small)");
    assert.ok(!attack.skills.includes("Attack Up (Small)"), "the wanted level isn't listed");
  });

  test("nothing is within reach of skills no set activates", () => {
    const { data } = loadShippedSetData();
    const q = query(["Health +50", "Guard +2", "Auto-Guard", "Earplug"], {
      armorRank: "high-rank",
      weaponSlots: 2,
    });
    assert.ok(!hasSet(q, q.skills));
    assert.deepEqual(reachableSkills(data, q), { base: "none", trees: [] });
  });

  test("with no skills chosen, lists what any set can activate", () => {
    const { data } = loadShippedSetData();
    const reach = reachableSkills(data, query([], { armorRank: "low-rank", weaponSlots: 0 }));
    assert.equal(reach.base, "ok");
    assert.ok(reach.trees.some((t) => t.skills.includes("Attack Up (Small)")));
  });
});

/** Does `pieces`, locked in every slot, activate `skills` under `q`? (A full search.) */
const armorDoes = (q: SearchQuery, pieces: Piece[], skills: string[]) =>
  searchSets(loadShippedSetData().data, {
    ...q,
    skills,
    lockPieces: pieces.map((p) => p.id),
    limit: 1,
  }).sets.length > 0;

/** The best set for `q`. */
const firstSet = (q: SearchQuery): ArmorSet => {
  const set = searchSets(loadShippedSetData().data, q).sets[0];
  assert.ok(set, "the query has a set");
  return set;
};

/** A tree's positive levels, weakest first. */
const levelsOf = (tree: string) =>
  loadShippedSetData()
    .data.trees.find((t) => t.tree === tree)!
    .skills.filter((s) => s.points > 0)
    .sort((a, b) => a.points - b.points);

/** Points of a skill by name. */
const pointsOf = (name: string) =>
  loadShippedSetData()
    .data.trees.flatMap((t) => t.skills)
    .find((s) => s.name === name)!.points;

describe("bonus skills", () => {
  test("agree with searches with the set's pieces locked, tree by tree", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Large)", "Sharpness +1"], { weaponSlots: 1, sort: "slots" });
    const set = firstSet(q);
    const bonus = new Map(bonusSkills(data, q, set.pieces, set.totals).map((b) => [b.tree, b]));
    let checked = 0;
    for (const tree of data.trees) {
      if (tree.tree === TORSO_UP_TREE) continue;
      const above = levelsOf(tree.tree).filter((l) => l.points > (set.totals[tree.tree] ?? 0));
      if (above.length === 0) {
        assert.ok(!bonus.has(tree.tree), `${tree.tree}: nothing stronger to add`);
        continue;
      }
      const others = q.skills.filter((n) => !tree.skills.some((s) => s.name === n));
      const found = bonus.get(tree.tree);
      const at = found ? above.findIndex((l) => l.name === found.skill) : -1;
      if (found) {
        assert.ok(at >= 0, `${found.skill} is above what the set has`);
        assert.ok(armorDoes(q, set.pieces, [...others, found.skill]), found.skill);
      }
      // The next level up (or the weakest, when none is listed) is out of reach.
      const next = above[at + 1];
      if (next) assert.ok(!armorDoes(q, set.pieces, [...others, next.name]), next.name);
      checked++;
    }
    assert.ok(bonus.size > 0 && checked > bonus.size);
  });

  test("never list Torso Up, nor a level the set already activates", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Small)"], { sort: "slots" });
    const set = firstSet(q);
    const bonus = bonusSkills(data, q, set.pieces, set.totals);
    assert.ok(bonus.length > 0);
    for (const b of bonus) {
      assert.notEqual(b.tree, TORSO_UP_TREE);
      assert.ok(pointsOf(b.skill) > (set.totals[b.tree] ?? 0), `${b.skill} is already active`);
    }
  });

  test("raise a wanted skill to a stronger level", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Small)"], { sort: "slots" });
    const set = firstSet(q);
    const attack = bonusSkills(data, q, set.pieces, set.totals).find((b) => b.tree === "Attack");
    assert.ok(attack, "a stronger Attack Up fits");
    assert.ok(pointsOf(attack.skill) > pointsOf("Attack Up (Small)"));
  });

  test("with no slot free, list only skills the armor can still reach", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Large)", "Sharpness +1"], { weaponSlots: 0 });
    const set = searchSets(data, q).sets.find((s) => s.freeSlots === 0);
    assert.ok(set, "a set with every slot taken");
    // Jewels may move, but each skill listed still checks out with a search.
    for (const b of bonusSkills(data, q, set.pieces, set.totals)) {
      assert.ok(armorDoes(q, set.pieces, [b.skill]), b.skill);
    }
  });

  test("with bad skills allowed, list at least as much", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Large)", "Sharpness +1"], { weaponSlots: 1, sort: "slots" });
    const set = firstSet(q);
    const strict = bonusSkills(data, q, set.pieces, set.totals);
    const loose = new Map(
      bonusSkills(data, { ...q, allowBadSkills: true }, set.pieces, set.totals).map((b) => [
        b.tree,
        b.skill,
      ]),
    );
    for (const b of strict) {
      const other = loose.get(b.tree);
      assert.ok(other && pointsOf(other) >= pointsOf(b.skill), b.skill);
    }
    for (const [tree, skill] of loose) {
      if (strict.some((b) => b.tree === tree && b.skill === skill)) continue;
      const others = q.skills.filter((n) => !levelsOf(tree).some((s) => s.name === n));
      assert.ok(
        armorDoes({ ...q, allowBadSkills: true }, set.pieces, [...others, skill]),
        `${skill} with bad skills`,
      );
    }
  });

  test("use only the decorations the quest progress allows", () => {
    const { data } = loadShippedSetData();
    const q = query(["Attack Up (Small)"], { sort: "slots" });
    const set = firstSet(q);
    const early = {
      ...q,
      progress: { village: VILLAGE_STAGES[0], guild: { rank: "low-rank" as const, stars: 1 } },
    };
    const all = new Map(bonusSkills(data, q, set.pieces, set.totals).map((b) => [b.tree, b]));
    const few = bonusSkills(data, early, set.pieces, set.totals);
    assert.ok(few.length < all.size, "fewer decorations, fewer skills");
    for (const b of few) {
      const full = all.get(b.tree);
      assert.ok(full && pointsOf(full.skill) >= pointsOf(b.skill), b.skill);
      const others = q.skills.filter((n) => !levelsOf(b.tree).some((s) => s.name === n));
      assert.ok(armorDoes(early, set.pieces, [...others, b.skill]), b.skill);
    }
  });

  test("count the torso's decorations again for each Torso Up piece", () => {
    const { data } = loadShippedSetData();
    const q = query([], { weaponSlots: 0 });
    const wearable = (p: Piece) => p.hunterType !== "Gunner" && p.sex !== "Female";
    const torso = data.pieces.find(
      (p) => p.slot === "plate" && p.slots === 3 && wearable(p) && !p.torsoUp,
    )!;
    const ups = ["helmet", "gauntlets", "waist", "leggings"].map((slot) =>
      data.pieces.find((p) => p.slot === slot && p.torsoUp && wearable(p) && p.slots === 0)!,
    );
    assert.ok(torso && ups.every(Boolean), "a 3-slot torso and four Torso Up pieces");
    const pieces = [torso, ...ups];
    // The same pieces, but not Torso Up: the torso's jewels count once.
    const plain = [torso, ...ups.map((p) => ({ ...p, torsoUp: false, points: {} }))];
    const totals = { ...torso.points };
    const withUps = bonusSkills(data, q, pieces, totals);
    const without = new Map(bonusSkills(data, q, plain, totals).map((b) => [b.tree, b.skill]));
    const stronger = withUps.filter((b) => {
      const other = without.get(b.tree);
      return !other || pointsOf(b.skill) > pointsOf(other);
    });
    assert.ok(stronger.length > 0, "Torso Up pieces reach stronger levels");
    for (const b of stronger.slice(0, 5)) assert.ok(armorDoes(q, pieces, [b.skill]), b.skill);
  });
});
