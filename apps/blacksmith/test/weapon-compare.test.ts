import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePicks, picksKey } from "../src/lib/compare-store";
import { getWeapon } from "../src/lib/weapons";
import type { Weapon } from "../src/lib/types";
import {
  arrowCount,
  bestOf,
  comparable,
  difference,
  figures,
  rowValue,
} from "../src/lib/weapon-compare";

const weapon = (patch: Partial<Weapon>): Weapon => ({
  name: "Test",
  slug: "test",
  type: "long-sword",
  attack: 480,
  raw_attack: 100,
  affinity: "0%",
  slots: 0,
  rarity: 1,
  ...patch,
});

test("effective raw takes the top sharpness colour and affinity's average", () => {
  // Blue (1.25), +20% affinity plus blue's +5: 100 × 1.25 × (1 + 0.25 × 0.25).
  const f = figures(weapon({ sharpness: [1, 1, 1, 1, 1, 0, 0], affinity: "20%" }));
  assert.equal(f.sharpness, 4);
  assert.equal(f.effectiveRaw, 100 * 1.25 * (1 + 0.25 * 0.25));
  // Sharpness +1 reaching no new colour still applies: the same figure.
  assert.equal(rowValue(f, "effectiveRawPlus"), f.effectiveRaw);
});

test("gunners compare on raw and affinity, without sharpness", () => {
  const f = figures(
    weapon({
      type: "light-bowgun",
      raw_attack: 200,
      affinity: "-10%",
      reload: "Fast",
      recoil: "Weak",
    }),
  );
  assert.equal(rowValue(f, "sharpness"), null);
  assert.equal(f.effectiveRaw, 200 * (1 - 0.025));
  assert.equal(f.reload, 3);
  assert.equal(f.recoil, 2);
});

test("element per hit is a tenth of the shown value at the sharpness colour; statuses have none", () => {
  const f = figures(
    weapon({
      type: "dual-blades",
      sharpness: [1, 1, 1, 1, 1, 1, 0],
      elements: [
        { name: "Fire", attack: 250 },
        { name: "Poison", attack: 180 },
      ],
    }),
  );
  assert.equal(f.elements[0]!.hit, 25 * 1.125);
  assert.equal(f.elements[1]!.hit, null);
});

test("a real weapon: True Devil Slicer", () => {
  const w = getWeapon("long-sword", "true-devil-slicer")!;
  const f = figures(w);
  assert.equal(f.attack, 816);
  assert.equal(f.elements[0]?.name, "Thunder");
});

test("best of a row: highest, none on a tie, a lone value or an unranked row", () => {
  assert.equal(bestOf([100, 120, null], "attack"), 120);
  // Cost is an upgrade step for one weapon and a whole forging for another.
  assert.equal(bestOf([500, 300], "cost"), null);
  assert.equal(bestOf([100, 100], "attack"), null);
  assert.equal(bestOf([100, null], "attack"), null);
  // Rarity is neither better nor worse.
  assert.equal(bestOf([4, 7], "rarity"), null);
  // Ties after rounding are ties.
  assert.equal(bestOf([169.2, 168.9], "effectiveRaw"), null);
});

test("difference from the baseline, as shown", () => {
  assert.deepEqual(difference("attack", 816, 720), { by: 96, better: true });
  assert.equal(difference("cost", 70000, 6350), null);
  assert.deepEqual(difference("elementHit", 55.25, 45), { by: 10.3, better: true });
  assert.equal(difference("attack", 720, 720), null);
});

test("picks from a link: known types, each once, four at most", () => {
  const picks = parsePicks(
    "long-sword/a,long-sword/a,spear/b,great-sword/c,bow/d,lance/e,hammer/f",
  );
  assert.equal(picksKey(picks), "long-sword/a,great-sword/c,bow/d,lance/e");
  assert.deepEqual(parsePicks(null), []);
});

test("rows compare only between like weapons", () => {
  const sword = figures(weapon({ elements: [{ name: "Thunder", attack: 450 }] }));
  const fireSword = figures(weapon({ elements: [{ name: "Fire", attack: 300 }] }));
  const horn = figures(
    weapon({ type: "hunting-horn", elements: [{ name: "Thunder", attack: 300 }] }),
  );
  const bowgun = figures(weapon({ type: "heavy-bowgun" }));
  assert.equal(comparable("attack", sword, horn), false);
  assert.equal(comparable("effectiveRaw", sword, horn), true);
  assert.equal(comparable("effectiveRaw", sword, bowgun), false);
  assert.equal(comparable("element", sword, horn), true);
  assert.equal(comparable("element", sword, fireSword), false);
  assert.equal(comparable("slots", sword, bowgun), true);
});

test("arrows grow with the difference", () => {
  assert.equal(arrowCount("attack", 50, 720), 1);
  assert.equal(arrowCount("attack", 96, 720), 2);
  assert.equal(arrowCount("attack", -360, 816), 3);
  assert.equal(arrowCount("affinity", 15, 0), 2);
  assert.equal(arrowCount("slots", -2, 3), 2);
  assert.equal(arrowCount("sharpness", 6, 0), 4);
});
