import assert from "node:assert/strict";
import { saved } from "./save-data.js";
import { test } from "node:test";
import { jalTo } from "../src/patches/mips.js";
import { KIND_MELEE, KIND_RANGED } from "../src/patches/weapon-tree.js";
import { ARMOR_BUILDER_CODE, PART_KINDS, findArmorBuilder } from "../src/patches/new-gear.js";
import { Cpu } from "./mips-cpu.js";
import {
  B,
  CIRCLE,
  CROSS,
  EXTERNS,
  GS,
  MELEE,
  NAMED,
  NEW_GEAR_EXTERNS,
  NEW_SEEDED,
  NEW_WEAPONS,
  OBJECT,
  SAVE,
  badges,
  lobby,
  smithy,
  type Armor,
} from "./weapon-tree-smithy.js";

const NEW_ARMOR = saved("new_armor");

const SELECT = 0x0001;
const TRIANGLE = 0x1000;

/** The menus' rows' badges, by row. */
const rowBadge = (row: number) => [312 + 140 - 25 - 6 + 1, 32 + row * 36 + 5];

const seenBit = (s: { cpu: Cpu }, at: number, k: number) =>
  (s.cpu.u8(at + (k >> 3)) >> (k & 7)) & 1;

test("new gear: what's listed on the first visit is taken as seen", () => {
  const s = smithy({ newGear: { armor: [{ kind: 1, id: 1, name: "Helm" }] } });
  let f = s.frame();
  assert.deepEqual(badges(f.placed), []);
  assert.equal(s.cpu.u8(NEW_SEEDED), 3);
  assert.equal(seenBit(s, NEW_ARMOR, 0), 1);
  f = s.frame(CROSS);
  assert.ok(!f.prints.includes("NEW"));
});

test("new gear: a weapon newly listed has a badge in the first menu and the tree, and SELECT lists only it", () => {
  // Lone Blade's key material, not yet found.
  const hidden = new Set([102]);
  const melee = MELEE.map((w) =>
    w.id === 9 ? { ...w, create: [[102, 1]] as [number, number][] } : w,
  );
  const s = smithy({ newGear: {}, melee, unfound: (item) => hidden.has(item) });
  s.frame();
  hidden.clear();
  // Into the tree and back: counted again.
  s.frame(CROSS);
  s.frame(CIRCLE);
  // Create Weapon's, in Weaponcraft's menu, and Weaponcraft's in the first.
  let f = s.frame();
  assert.deepEqual(badges(f.placed), [rowBadge(0)]);
  f = s.frame(CIRCLE);
  f = s.frame();
  assert.deepEqual(badges(f.placed), [rowBadge(0)]);
  s.frame(CROSS);
  f = s.frame(CROSS);
  // Its row's and its class's.
  assert.equal(f.prints.filter((p) => p === "NEW").length, 2);
  f = s.frame(SELECT);
  assert.deepEqual(
    f.prints.filter((p) => NAMED.has(p)),
    ["Lone Blade"],
  );
  assert.ok(f.prints.some((p) => p.includes("All")));
  // The cursor's been on it: seen.
  assert.equal(seenBit(s, NEW_WEAPONS, 9), 1);
  f = s.frame(SELECT);
  assert.ok(f.prints.includes("Iron Sword"));
  s.frame(CIRCLE);
  f = s.frame();
  assert.deepEqual(badges(f.placed), []);
  f = s.frame(CROSS);
  assert.ok(!f.prints.includes("NEW"));
});

test("new gear: SELECT with nothing new says so", () => {
  const s = smithy({ newGear: {} });
  s.frame(CROSS);
  const f = s.frame(SELECT);
  assert.ok(f.prints.includes("Nothing new"));
  assert.ok(f.prints.includes("Iron Sword"));
});

const ARMOR: Armor[] = [
  { kind: 1, id: 1, name: "Helm" },
  { kind: 1, id: 2, name: "Cap" },
  { kind: 2, id: 1, name: "Mail" },
  { kind: 0, id: 1, name: "Greaves" },
  { kind: 1, id: 3, name: "Gunner's Cap", wearers: 1 | 8 },
  { kind: 1, id: 4, name: "Lady's Helm", wearers: 2 | 12 },
];

/** The smithy at Armorcraft's part menu, Blademaster's armor, with everything listed new. */
function armorcraft(seeded = 3, newGear: { armor?: Armor[]; tree?: boolean } = {}) {
  const s = smithy({ newGear: { armor: ARMOR, seeded, ...newGear } });
  s.cpu.setU8(OBJECT + 0x21, 1);
  s.cpu.setU8(OBJECT + 0x24, 1);
  const f = s.frame();
  s.cpu.setU8(OBJECT + 0x21, 3);
  s.cpu.setU8(OBJECT + 0x25, 0);
  s.cpu.setU8(OBJECT + 0x26, 0);
  s.cpu.setU8(OBJECT + 0x27, 5);
  s.cpu.setU8(OBJECT + 0x30, 1);
  return { s, first: f };
}

test("new gear: Armorcraft's badges, and the parts' sixth row, New Armor", () => {
  const { s, first } = armorcraft();
  // The first menu: Weaponcraft's and Armorcraft's.
  assert.deepEqual(badges(first.placed), [rowBadge(0), rowBadge(1)]);
  const f = s.frame();
  // Helmet (Helm, Cap: not the Gunner's or a woman's), Plate, Leggings, New Armor.
  assert.deepEqual(badges(f.placed), [rowBadge(0), rowBadge(1), rowBadge(4), rowBadge(5)]);
  assert.ok(f.drawn.some((d) => d.name === "rf_tree_title_bar" && d.args[1] === 32 + 5 * 36));
  assert.deepEqual(
    f.placed.filter((p) => p.text === "New Armor").map((p) => [p.x, p.y, p.colour]),
    [[316, 32 + 5 * 36 + 5, 0]],
  );
  // Its rows are the game's five again when it draws.
  assert.equal(s.cpu.u8(OBJECT + 0x27), 5);
});

test("new gear: New Armor lists every part's new pieces, each seen once the cursor's left it", () => {
  const { s } = armorcraft();
  s.frame();
  s.cpu.setU8(OBJECT + 0x26, 5);
  let f = s.frame(CROSS);
  const list = s.cpu.u32(OBJECT + 0x10);
  assert.equal(list, OBJECT + 0x6c);
  assert.equal(s.cpu.u32(OBJECT + 0x48), 4);
  assert.deepEqual(
    [0, 1, 2, 3].map((k) => s.cpu.u16(list + k * 16 + 14)),
    [0, 1, 2, 3],
  );
  // The title's part is the cursor's piece's: Helmet.
  assert.equal(s.cpu.u8(OBJECT + 0x26), 0);
  const rows = [0, 1, 2, 3].map((r) => 48 + r * 16 + 1);
  assert.deepEqual(
    badges(f.placed).map(([, y]) => y),
    rows,
  );
  // Down: the Helm's seen.
  s.cpu.setU32(OBJECT + 0x40, 1);
  s.cpu.setU16(OBJECT + 0x3c, 1);
  f = s.frame();
  assert.equal(seenBit(s, NEW_ARMOR, 0), 1);
  assert.deepEqual(
    badges(f.placed).map(([, y]) => y),
    rows.slice(1),
  );
  // ○ and back to the parts: the cursor on New Armor, the Cap seen as it left it.
  s.frame(CIRCLE);
  f = s.frame();
  assert.equal(s.cpu.u8(OBJECT + 0x26), 5);
  assert.equal(seenBit(s, NEW_ARMOR, 1), 1);
  assert.deepEqual(badges(f.placed), [rowBadge(1), rowBadge(4), rowBadge(5)]);
});

test("new gear: with nothing new, New Armor is grey and has no badge", () => {
  const { s } = armorcraft(0);
  const f = s.frame();
  assert.deepEqual(badges(f.placed), []);
  assert.deepEqual(
    f.placed.filter((p) => p.text === "New Armor").map((p) => p.colour),
    [10],
  );
});

test("new gear's finder: Armorcraft's builder, its part kinds and calls", () => {
  const { overlay } = lobby();
  const { reader, loadBase } = overlay.ovl as unknown as {
    reader: { buf: Buffer };
    loadBase: number;
  };
  const code = reader.buf;
  const builder = 0x09aa29b8;
  code.writeUInt32LE(jalTo(builder), EXTERNS.rf_tree_list + 0xd0 - loadBase);
  ARMOR_BUILDER_CODE.forEach((w, k) =>
    code.writeUInt32LE(w >>> 0, builder + 0xa4 + k * 4 - loadBase),
  );
  const game = { lobbyTask: overlay } as Parameters<typeof findArmorBuilder>[0];
  assert.equal(
    findArmorBuilder(game, EXTERNS.rf_tree_list),
    "this game's Armorcraft parts don't match",
  );
  Buffer.from(PART_KINDS).copy(code, 0x09b078f8 - loadBase);
  assert.deepEqual(findArmorBuilder(game, EXTERNS.rf_tree_list), {
    rf_new_part_kinds: 0x09b078f8,
    rf_new_armor_flags: NEW_GEAR_EXTERNS.rf_new_armor_flags,
    creatable: EXTERNS.rf_tree_creatable,
  });
  code.writeUInt32LE(0, builder + 0xa4 + 10 * 4 - loadBase);
  assert.equal(
    findArmorBuilder(game, EXTERNS.rf_tree_list),
    "this game's Armorcraft list doesn't match",
  );
});

test("new gear: SELECT's view improves from the weapon in the box, with a ranged weapon of the same ID there too", () => {
  const s = smithy({ newGear: { seeded: 3 } });
  // Hunter's Bow (ranged 3) in slot 1: Bone Blade, melee 3, isn't in the box.
  s.cpu.setU8(SAVE + 0x548 + 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 13, KIND_RANGED);
  s.cpu.setU16(SAVE + 0x548 + 14, 3);
  s.frame(CROSS);
  const f = s.frame(SELECT);
  assert.deepEqual(
    f.prints.filter((p) => NAMED.has(p)),
    ["Buster Sword", "Steel Sword", "Bone Blade", "Lone Blade"],
  );
  s.frame(CROSS);
  s.frame(CROSS);
  assert.deepEqual([s.made, s.madeIn], [[4], [0]], "from the Iron Sword");
});

test("new gear: △'s recipe stays with its weapon when SELECT puts another under the cursor", () => {
  const s = smithy({
    newGear: { seeded: 3 },
    creates: [{ kind: KIND_MELEE, id: 1, type: GS, create: [[101, 2]] }],
  });
  const needs = (f: ReturnType<typeof s.frame>) =>
    f.drawn.filter((d) => d.name === "rf_item_icon").map((d) => d.args[0]);
  assert.deepEqual(needs(s.frame(CROSS)), [100], "Iron Sword");
  assert.deepEqual(needs(s.frame(TRIANGLE)), [101], "its other recipe");
  const f = s.frame(SELECT);
  assert.equal(
    f.prints.find((p) => NAMED.has(p)),
    "Buster Sword",
  );
  assert.deepEqual(needs(f), [200], "Buster Sword's own");
});

test("new gear: back from New Armor once its last piece is seen, the cursor's on Leggings", () => {
  const { s } = armorcraft();
  // Only the Helm is new.
  s.cpu.setU8(NEW_ARMOR, 0b1110);
  s.frame();
  s.cpu.setU8(OBJECT + 0x26, 5);
  s.frame(CROSS);
  assert.equal(s.cpu.u32(OBJECT + 0x48), 1);
  s.frame(CIRCLE);
  const f = s.frame();
  assert.equal(s.cpu.u8(OBJECT + 0x26), 4);
  assert.equal(seenBit(s, NEW_ARMOR, 0), 1);
  assert.deepEqual(badges(f.placed), []);
  assert.deepEqual(
    f.placed.filter((p) => p.text === "New Armor").map((p) => p.colour),
    [10],
  );
});

test("new gear: SELECT back to the whole tree keeps the cursor on its weapon", () => {
  const s = smithy({ newGear: { seeded: 3 } });
  s.frame(CROSS);
  s.frame(SELECT);
  s.frame(B.down);
  s.frame(B.down);
  const f = s.frame(SELECT);
  // Iron Sword, Buster Sword, Steel Sword, Dark Long, Bone Blade: the fifth row.
  assert.equal(f.drawn.find((d) => d.name === "rf_box")!.args[2], 4);
});

test("new gear: a weapon in the box is seen, so it isn't new once it's gone", () => {
  const s = smithy({ newGear: {}, seen: [] });
  // Dark Long (8): no create entry, and Steel Sword, which improves into it, isn't in the box.
  s.cpu.setU8(SAVE + 0x548 + 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 13, KIND_MELEE);
  s.cpu.setU16(SAVE + 0x548 + 14, 8);
  s.frame();
  assert.equal(seenBit(s, NEW_WEAPONS, 8), 1);
});

test("new gear: the class's title loses its NEW with its last new weapon seen", () => {
  const s = smithy({
    newGear: { seeded: 3 },
    melee: [
      { id: 1, name: "Iron Sword", type: GS, rarity: 0, create: [[100, 1]] },
      { id: 9, name: "Lone Blade", type: GS, rarity: 1, create: [[100, 1]] },
    ],
  });
  let f = s.frame(CROSS);
  assert.equal(f.prints.filter((p) => p === "NEW").length, 2, "Lone Blade's and the class's");
  f = s.frame(B.down);
  assert.equal(
    f.prints.filter((p) => p === "NEW").length,
    1,
    "Lone Blade's, until the tree's built again",
  );
});

test("new gear: in the armor list, NEW is after a long name", () => {
  const { s } = armorcraft(3, {
    armor: [
      { kind: 1, id: 1, name: "Dark Ukanlos Hessian" },
      { kind: 1, id: 2, name: "Cap" },
    ],
  });
  s.frame();
  const f = s.frame(CROSS);
  // 500z: three digits and the z, right-aligned at 460; the long name ends at 265 + 20 x 7.
  assert.deepEqual(badges(f.placed), [
    [265 + 20 * 7 + 2 + 1, 49],
    [460 - 4 * 7 - 25 - 4 + 1, 65],
  ]);
});

test("new gear: □'s info on the armor list has no badges over its windows", () => {
  const { s } = armorcraft(3, {
    armor: [
      { kind: 1, id: 1, name: "Cap" },
      { kind: 1, id: 2, name: "Hood" },
    ],
  });
  s.frame();
  let f = s.frame(CROSS);
  assert.equal(badges(f.placed).length, 2, "the list's rows have theirs");
  // The info shown (its page, then on its way out), and its windows sliding in or out.
  for (const [at, value] of [
    [0x22, 1],
    [0x22, 2],
    [0x38, 6],
    [0x38, 1],
  ] as const) {
    s.cpu.setU8(OBJECT + at, value);
    f = s.frame();
    assert.deepEqual(badges(f.placed), [], `none with +0x${at.toString(16)} at ${value}`);
    s.cpu.setU8(OBJECT + at, 0);
  }
  f = s.frame();
  assert.equal(badges(f.placed).length, 2, "back with the info closed");
});

test("new gear: the piece under the cursor is seen while □'s info is shown", () => {
  const { s } = armorcraft(3, {
    armor: [
      { kind: 1, id: 1, name: "Cap" },
      { kind: 1, id: 2, name: "Hood" },
    ],
  });
  s.frame();
  s.frame(CROSS);
  s.cpu.setU8(OBJECT + 0x22, 1);
  s.cpu.setU8(OBJECT + 0x38, 6);
  s.frame();
  // Down, with the info open: the first piece is seen though its badge isn't drawn.
  s.cpu.setU32(OBJECT + 0x40, 1);
  s.cpu.setU16(OBJECT + 0x3c, 1);
  const f = s.frame();
  assert.deepEqual(badges(f.placed), []);
  assert.equal(seenBit(s, NEW_ARMOR, 0), 1);
});

test("new gear without the weapon tree: Armorcraft's marks, none on Weaponcraft", () => {
  const { s, first } = armorcraft(3, { tree: false });
  assert.deepEqual(badges(first.placed), [rowBadge(1)]);
  const f = s.frame();
  assert.deepEqual(badges(f.placed), [rowBadge(0), rowBadge(1), rowBadge(4), rowBadge(5)]);
});
