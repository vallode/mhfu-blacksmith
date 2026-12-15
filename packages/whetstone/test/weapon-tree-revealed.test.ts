import assert from "node:assert/strict";
import { test } from "node:test";
import { KIND_MELEE } from "../src/patches/weapon-tree.js";
import { CIRCLE, CROSS, GS, MELEE, SAVE, smithy, type Weapon } from "./weapon-tree-smithy.js";

const treeRows = (prints: string[], weapons: Weapon[]) =>
  prints.filter((p) => weapons.some((w) => w.name === p));

test("only revealed weapons are in the tree: listed, in the box, or one improvement from it", () => {
  const s = smithy({ seen: [] });
  const f = s.frame(CROSS);
  // Dark Long improves from Steel Sword, which isn't in the box.
  assert.deepEqual(treeRows(f.prints, MELEE), [
    "Iron Sword",
    "Buster Sword",
    "Steel Sword",
    "Bone Blade",
    "Buster Sword",
    "Lone Blade",
  ]);
});

test("a revealed weapon past one that isn't goes under the one above, or at the top", () => {
  const chain: Weapon[] = [
    { id: 1, name: "First", type: GS, rarity: 0, into: [3], create: [[101, 1]] },
    { id: 3, name: "Second", type: GS, rarity: 1, into: [4] },
    { id: 4, name: "Third", type: GS, rarity: 2, create: [[100, 1]] },
  ];
  // The Iron Sword in the box is ID 1, so take it out: "Second" is hidden.
  const open = (unfound?: (item: number) => boolean) => {
    const s = smithy({ melee: chain, seen: [], unfound });
    s.cpu.setU8(SAVE + 0x548, 0);
    return s.frame(CROSS);
  };
  const icons = (f: ReturnType<typeof open>) =>
    f.drawn.filter((d) => d.name === "rf_equipment_icon").map((d) => d.args.slice(1, 3));
  const both = open();
  assert.deepEqual(treeRows(both.prints, chain), ["First", "Third"]);
  assert.deepEqual(icons(both).slice(0, 2), [
    [1, 226],
    [4, 236],
  ]);
  // Nothing above it revealed (First's key material not found): at the top.
  const last = open((item) => item === 101);
  assert.deepEqual(treeRows(last.prints, chain), ["Third"]);
  assert.deepEqual(icons(last)[0], [4, 226]);
});

test("a weapon that's been revealed stays in the tree", () => {
  for (const newGear of [undefined, { seeded: 3 }]) {
    const s = smithy({ newGear, seen: [] });
    s.frame(CROSS);
    s.frame(CIRCLE);
    // The Iron Sword's gone, and its create entry's no longer one the game would list.
    s.cpu.setU8(SAVE + 0x548, 0);
    s.frame();
    const f = s.frame(CROSS);
    // What it improves into went with it, unless it was seen: without new gear, all that's listed is.
    assert.equal(f.prints.includes("Steel Sword"), !newGear, `${!!newGear}`);
    assert.ok(f.prints.includes("Iron Sword"));
  }
});

test("a shard the game doesn't list isn't in the tree", () => {
  const creates = [
    { kind: KIND_MELEE, id: 1501, type: GS, create: [[100, 1]] as [number, number][] },
  ];
  const listed = smithy({ creates });
  assert.ok(listed.frame(CROSS).prints.includes("Item 820"));
  // Its key material not found.
  const unlisted = smithy({
    creates: [{ ...creates[0]!, create: [[103, 1]] }],
    unfound: (item) => item === 103,
  });
  assert.ok(!unlisted.frame(CROSS).prints.includes("Item 820"));
});

test("weapons that aren't revealed and improve back into each other don't hang the tree", () => {
  const loop: Weapon[] = [
    { id: 1, name: "First", type: GS, rarity: 0, create: [[100, 1]] },
    { id: 3, name: "Second", type: GS, rarity: 1, into: [4] },
    { id: 4, name: "Third", type: GS, rarity: 2, into: [3] },
    { id: 5, name: "Fourth", type: GS, rarity: 0, into: [3] },
  ];
  const s = smithy({ melee: loop, seen: [] });
  s.cpu.setU8(SAVE + 0x548, 0);
  assert.deepEqual(treeRows(s.frame(CROSS).prints, loop), ["First"]);
});
