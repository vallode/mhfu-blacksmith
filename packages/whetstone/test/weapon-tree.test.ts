import assert from "node:assert/strict";
import { test } from "node:test";
import { jalTo } from "../src/patches/mips.js";
import { EQUIPMENT_ICON_SIGNATURE } from "../src/patches/hud-text.js";
import {
  AFFINITY_SIGNATURE,
  ATTRIBUTES_SIGNATURE,
  BUILDER_CODE,
  CARD_WINDOW_SIGNATURE,
  FRAME_SIGNATURE,
  GAUGE_SIGNATURE,
  KIND_MELEE,
  KIND_RANGED,
  MATERIAL_SIGNATURE,
  PAGES_SIGNATURE,
  RARITY_SIGNATURE,
  RUN_END,
  SLOTS_SIGNATURE,
  STEP_CODE,
  TITLE_BAR_SIGNATURE,
  VIEW_CODE,
  VIEW_QUEUE_CODE,
  ZENNY_SIGNATURE,
  findScreenParts,
  findWeaponTreeSites,
} from "../src/patches/weapon-tree.js";
import {
  type Weapon,
  B,
  BUILDER,
  CIRCLE,
  CROSS,
  EXTERNS,
  GS,
  HUNTER,
  LBG,
  MELEE,
  NAMED,
  OBJECT,
  RANGED,
  SAVE,
  VIEW_QUEUE,
  lobby,
  smithy,
} from "./weapon-tree-smithy.js";

test("the finder: the smithy's task, its one call, the pad, sound and HUD", () => {
  const { overlay, task, call } = lobby();
  const found = findWeaponTreeSites(overlay);
  assert.ok(typeof found !== "string", String(found));
  assert.equal(found.externs.rf_tree_smithy, task);
  assert.equal(found.externs.rf_tree_pad, 0x089cc438);
  assert.equal(found.externs.rf_tree_hud, 0x089cbbec);
  assert.deepEqual(
    found.calls.map((c) => c.call),
    [call, task + 0x158 + RUN_END.at + 4, task + 0x158 + RUN_END.at + 16],
  );
  assert.deepEqual(
    found.calls.map((c) => c.target),
    [task, EXTERNS.rf_tree_draw, EXTERNS.rf_tree_draw_over],
  );
  for (const name of [
    "rf_tree_class",
    "rf_tree_list",
    "rf_tree_viewer",
    "rf_tree_view",
    "rf_tree_queue",
    "rf_tree_drawer",
    "rf_tree_choose",
    "rf_tree_target",
    "rf_tree_creatable",
    "rf_tree_draw",
    "rf_tree_draw_over",
  ] as const) {
    assert.equal(found.externs[name], EXTERNS[name], name);
  }
  // Steps that keep other fields, or another class list: ○ couldn't go back, or × make a weapon.
  for (const [name, { at, words }] of Object.entries(STEP_CODE)) {
    for (const k of words.keys()) {
      const steps = lobby();
      const step = steps.task + 0x158 + at + k * 4 - 0x09a50000;
      steps.overlay.ovl.reader.buf.writeUInt32LE(0xffffffff, step);
      assert.equal(typeof findWeaponTreeSites(steps.overlay), "string", `${name} ${k}`);
    }
  }
  for (const k of BUILDER_CODE.keys()) {
    const builder = lobby();
    builder.overlay.ovl.reader.buf.writeUInt32LE(0xffffffff, BUILDER - 0x09a50000 + k * 4);
    assert.equal(typeof findWeaponTreeSites(builder.overlay), "string", `Create's list ${k}`);
  }
  for (const [at, words] of [
    [EXTERNS.rf_tree_view, VIEW_CODE],
    [VIEW_QUEUE, VIEW_QUEUE_CODE],
  ] as const) {
    for (const k of words.keys()) {
      const viewer = lobby();
      viewer.overlay.ovl.reader.buf.writeUInt32LE(0xffffffff, at - 0x09a50000 + k * 4);
      assert.equal(typeof findWeaponTreeSites(viewer.overlay), "string", `the viewer ${k}`);
    }
  }
  const classes = lobby();
  classes.overlay.ovl.reader.buf[0x09b078f0 - 0x09a50000] = 1;
  assert.equal(typeof findWeaponTreeSites(classes.overlay), "string");
  // A second call of the task: which the town's is isn't known.
  const two = lobby();
  two.overlay.ovl.reader.buf.writeUInt32LE(jalTo(two.task), 0x100);
  assert.equal(typeof findWeaponTreeSites(two.overlay), "string");
});

const SQUARE = 0x8000;

const TRIANGLE = 0x1000;

const SELECT = 0x1;

const HAMMER = 2;

test("a class's tree, as the site lays it out: roots by rarity, branches, aliases, the sibling class", () => {
  const s = smithy();
  const rows = (prints: string[]) => prints.filter((p) => NAMED.has(p));
  let f = s.frame(CROSS);
  assert.deepEqual(rows(f.prints), [
    "Iron Sword",
    "Buster Sword",
    "Steel Sword",
    "Dark Long",
    "Bone Blade",
    "Buster Sword",
    "Lone Blade",
  ]);
  assert.ok(!f.prints.includes("dummy"), "a weapon the disc has none of");
  // Long Swords: Great Swords that improve into one start a tree; one with no upgrades goes last.
  f = s.frame(B.r);
  assert.deepEqual(rows(f.prints), ["Steel Sword", "Dark Long", "Long Iron"]);
});

test("Create Weapon opens the tree, and ○ goes back to Weaponcraft's menu", () => {
  const s = smithy();
  let f = s.frame();
  assert.ok(f.ran && f.drew === 2, "Weaponcraft's menu, the game's own");
  assert.deepEqual(f.prints, []);
  const menu = s.menu();

  // × on Create Weapon: the tree, in place of the smithy, from that frame.
  f = s.frame(CROSS);
  assert.ok(!f.ran);
  assert.equal(f.drew, 0, "the menu isn't seen");
  assert.deepEqual(f.sounds, [0]);
  assert.ok(f.prints.includes("Iron Sword"), "the tree");
  f = s.frame();
  assert.ok(!f.ran && f.prints.includes("Iron Sword"));

  f = s.frame(CIRCLE);
  assert.deepEqual(f.sounds, [3]);
  assert.ok(
    !f.ran && f.prints.includes("Iron Sword"),
    "still drawn: the menu's from the next frame",
  );
  assert.deepEqual(s.menu(), menu);
  f = s.frame();
  assert.ok(f.ran && f.drew === 2);
  assert.deepEqual(f.prints, []);
  assert.ok(s.frame(CROSS).prints.includes("Iron Sword"), "and open it again");
});

test("Improve Weapon is the game's own box, and Weaponcraft's ○ the game's", () => {
  const s = smithy();
  s.cpu.setU8(OBJECT + 0x25, 1);
  let f = s.frame(CROSS);
  assert.ok(f.ran && f.drew === 2, "the smithy runs and draws");
  assert.deepEqual(f.prints, []);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 6, "Improve's box");
  f = s.frame(CIRCLE);
  assert.ok(f.ran);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 2);
  s.cpu.setU8(OBJECT + 0x25, 0);
  f = s.frame(CIRCLE);
  assert.ok(f.ran && f.drew === 2);
  assert.deepEqual(f.prints, []);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 1, "the first menu");
  f = s.frame(CROSS);
  assert.ok(f.ran && f.drew === 2);
  assert.deepEqual(f.prints, [], "× on Weaponcraft is its menu, not the tree");
});

test("the tree runs in place of the smithy", () => {
  const s = smithy();
  let f = s.frame(CROSS);
  assert.ok(
    f.prints.some((p) => p.includes("Great Sword")),
    "the class",
  );
  assert.ok(f.prints.includes("Iron Sword"));
  assert.ok(f.prints.includes("Dark Long"), "the sibling class in the branch");
  assert.ok(f.prints.includes("In your box"), "Iron Sword is owned");
  assert.ok(f.prints.includes("10%"), "its affinity");
  assert.equal(f.prints.filter((p) => p === "100").length, 1, "attack on the card, not the rows");
  // The Create screen's parts: title bar, zenny box, list window, page indicator, frames.
  const names = f.drawn.map((d) => d.name);
  for (const part of [
    "rf_tree_title_bar",
    "rf_tree_zenny",
    "rf_box",
    "rf_tree_pages",
    "rf_tree_frame",
  ]) {
    assert.ok(names.includes(part), part);
  }
  assert.equal(names.filter((n) => n === "rf_tree_frame").length, 1, "the left's window");
  const list = f.drawn.find((d) => d.name === "rf_box")!;
  assert.equal(list.args[2], 0, "the cursor bar on the first row");
  assert.deepEqual(
    f.drawn.find((d) => d.name === "rf_tree_pages")!.args.slice(2, 4),
    [0, 11],
    "class 1 of 11",
  );
  const icons = f.drawn.filter((d) => d.name === "rf_equipment_icon");
  assert.equal(icons.length, 8, "a melee icon for each of the 7 rows, and the chosen weapon's");
  assert.ok(icons.every((d) => d.args[0] === KIND_MELEE));
  assert.deepEqual(icons[0]!.args.slice(1, 3), [1, 226], "Iron Sword's, a root");
  assert.deepEqual(icons[1]!.args.slice(1, 3), [4, 236], "Buster Sword's, a level in");
  assert.ok(f.fills > 4 && f.fills < 200, `${f.fills} fills`);

  f = s.frame();
  assert.ok(!f.ran, "the smithy doesn't run under the tree");

  // Down to Buster Sword, then Steel Sword: improvable from the owned Iron Sword.
  s.frame(B.down);
  f = s.frame(B.down);
  assert.ok(f.prints.includes("Steel Sword"));
  assert.ok(!f.prints.some((p) => /Improve|Create|from /.test(p)));
  const zenny = f.placed.find((p) => p.text === "500z")!;
  assert.ok(zenny, "half the price");
  assert.ok(
    f.drawn.some((d) => d.name === "rf_item_icon" && d.args[0] === 200),
    "the material's icon",
  );
  const material = f.drawn.find((d) => d.name === "rf_item_icon")!;
  assert.ok(
    f.rects.some(
      (r) => r.x === material.args[1]! + 1 && r.y === material.args[2]! + 1 && r.rgb === 0x3cc83c,
    ),
    "a green pip on it: 3 in the box, 2 needed",
  );
  assert.deepEqual([zenny.x, zenny.y], [16, 230], "the window's bottom left");
  assert.deepEqual(material.args.slice(1, 3), [192, 229], "and its bottom right");
  assert.equal(f.drawn.find((d) => d.name === "rf_box")!.args[2], 2, "the cursor bar on row 3");
  assert.deepEqual(f.sounds, [1], "the cursor's sound");

  // Left folds Steel Sword's branch, then goes up to Iron Sword, then folds that.
  f = s.frame(B.left);
  assert.ok(!f.prints.includes("Dark Long"), "Steel Sword's branch folded");
  assert.ok(f.prints.includes("Steel Sword ~C05+~C00"), "a + after a folded branch");
  s.frame(B.left);
  f = s.frame(B.left);
  assert.ok(!f.prints.some((p) => p.startsWith("Steel Sword")), "Iron Sword's branch folded");
  f = s.frame(B.right);
  assert.ok(f.prints.includes("Steel Sword ~C05+~C00"), "and unfolded, Steel Sword's still folded");

  // × on Dark Long, which needs a Steel Sword: refused, though its material and zenny are there.
  s.frame(B.down);
  s.frame(B.down);
  s.frame(B.right);
  s.frame(B.down);
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7], "refused");
  assert.ok(!f.ran);
  assert.ok(f.prints.includes("Needs Steel Sword"), "says what it improves from");
  f = s.frame(SQUARE);
  assert.ok(!f.prints.includes("Needs Steel Sword"), "until a button's pressed");
  f = s.frame(CROSS);
  assert.ok(f.prints.includes("Needs Steel Sword"), "and in the info");
});

test("a weapon refused with what it improves from in the box names no weapon", () => {
  const s = smithy();
  s.cpu.setU16(SAVE + 0x3428 + 2, 1); // one of item 200, where Steel Sword takes 2
  s.frame(CROSS);
  s.frame(B.down);
  s.frame(B.down);
  const f = s.frame(CROSS);
  assert.ok(f.prints.includes("Steel Sword"));
  assert.deepEqual(f.sounds, [7], "refused");
  assert.ok(!f.prints.some((p) => p.startsWith("Needs")));
});

/** × on "Next", the first row that improves from another, refused. */
const refusedOn = (melee: Weapon[], info: boolean) => {
  const s = smithy({ melee, seen: [4] });
  s.frame(CROSS);
  s.frame(B.down);
  if (info) (s.frame(SQUARE), s.frame(SELECT));
  const f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7], "refused");
  return f;
};

test("the weapon named is the one that improves into it, not the row it's under", () => {
  const melee: Weapon[] = [
    { id: 1, name: "Iron Sword", type: GS, rarity: 0, create: [[100, 1]] },
    { id: 3, name: "First", type: GS, rarity: 1, into: [4], create: [[100, 1]] },
    { id: 4, name: "Second", type: GS, rarity: 1, into: [5], improve: [[200, 2]] },
    { id: 5, name: "Third", type: GS, rarity: 1, improve: [[200, 2]] },
  ];
  // Second isn't revealed, so Third is under First.
  const s = smithy({ melee, seen: [5] });
  const rows = s.frame(CROSS).prints.filter((p) => ["First", "Second", "Third"].includes(p));
  assert.deepEqual(rows, ["First", "Third"]);
  s.frame(B.down);
  const f = s.frame(CROSS);
  assert.ok(f.prints.includes("Needs Second"), f.prints.join());
});

test("the info names the whole weapon a refused one needs, in place of its zenny", () => {
  const into = (name: string): Weapon[] => [
    { id: 1, name: "Iron Sword", type: GS, rarity: 5, create: [[100, 1]] },
    { id: 3, name, type: GS, rarity: 0, into: [4], create: [[100, 1]] },
    { id: 4, name: "Next", type: GS, rarity: 0, improve: [[200, 2]] },
  ];
  // The game's longest names are 20 letters, told apart by their ends.
  const long = "Blango Fur Sword III";
  for (const info of [true, false]) {
    const f = refusedOn(into(long), info);
    const note = f.placed.find((p) => p.text === `Needs ${long}`);
    assert.ok(note, f.prints.join());
    assert.equal(
      f.placed.filter((p) => p.y === note.y && p.x < 230).length,
      1,
      "alone on its line",
    );
  }
  // A Japanese name is three bytes a letter and two columns: from the left, inside the window.
  const japanese = "アイアンストライク改と大剣の長い名前";
  const f = refusedOn(into(japanese), true);
  const note = f.placed.find((p) => p.text.startsWith("Needs "))!;
  const text = Buffer.from(note.text, "latin1").toString("utf8");
  assert.equal(text, `Needs ${japanese.slice(0, 13)}`);
  assert.equal(note.x, 16);
  assert.equal(f.placed.filter((p) => p.y === note.y && p.x < 230).length, 1);
});

test("□ shows the weapon itself with no SELECT, in the smithy's own viewer", () => {
  const s = smithy();
  s.frame(CROSS);
  s.frame(B.down);
  const menu = s.menu();
  let f = s.frame(SQUARE); // Buster Sword
  assert.deepEqual(f.sounds, [0]);
  const frames = () =>
    f.drawn.filter((d) => d.name === "rf_tree_frame").map((d) => d.args.slice(0, 4));
  assert.deepEqual(frames(), [
    [8, 24, 224, 80],
    [8, 104, 224, 152],
  ]);
  assert.ok(f.prints.includes("500z") && f.prints.includes("Attack:"));
  assert.ok(!f.drawn.some((d) => d.name === "rf_tree_card"));
  const until = (done: () => boolean) => {
    for (let k = 0; k < 30 && !done(); k++) f = s.frame();
    assert.ok(done());
  };
  assert.equal(s.viewer.loaded.length, 0, "not at once: the cursor may be moving on");
  until(() => s.viewer.shown > 0);
  assert.deepEqual(s.viewer.loaded, [[KIND_MELEE, 4]]);
  const turned = s.viewer.turned;
  s.frame();
  assert.equal(s.viewer.turned, turned + 1, "it turns");
  assert.deepEqual(s.menu(), menu, "the menus' list is theirs");

  // The next weapon: the last one's isn't drawn while this one's loads.
  let shown = s.viewer.shown;
  s.frame(B.down);
  assert.equal(s.viewer.shown, shown);
  until(() => s.viewer.loaded.length === 2);
  assert.deepEqual(s.viewer.loaded[1], [KIND_MELEE, 5]);
  assert.equal(s.viewer.shown, shown);

  // × while it loads waits for it, and other buttons with it.
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, []);
  f = s.frame(B.down);
  assert.deepEqual(f.sounds, []);
  until(() => s.cpu.u8(OBJECT + 0x21) === 8);
  assert.ok(s.viewer.away, "the question's put it away");
  const away = s.viewer.away;
  s.frame(CIRCLE); // No: the preview again
  until(() => s.viewer.loaded.length === 3);
  assert.deepEqual(s.viewer.loaded[2], [KIND_MELEE, 5]);

  // Leaving it while it loads: SELECT and □ don't wait, ○ out of the tree does.
  f = s.frame(SELECT);
  assert.deepEqual(f.sounds, [0]);
  assert.ok(f.drawn.some((d) => d.name === "rf_tree_card"));
  s.frame(SQUARE);
  f = s.frame(SQUARE);
  assert.ok(
    f.drawn.some((d) => d.name === "rf_tree_card"),
    "the one last shown",
  );
  s.frame(SQUARE);
  s.frame(CIRCLE);
  until(() => s.frame().ran);
  assert.equal(s.viewer.away, away + 1);

  // Back to a weapon it has shown: loaded again, the tree opened anew on the weapon itself.
  s.frame(CROSS);
  s.frame(SQUARE);
  shown = s.viewer.shown;
  until(() => s.viewer.shown > shown);
  s.frame(SELECT);
  s.frame();
  shown = s.viewer.shown;
  s.frame(SELECT);
  until(() => s.viewer.shown > shown);

  // A bow, of the ranged table; left and right have no pages to turn.
  s.frame(B.l);
  until(() => s.viewer.loaded.at(-1)![0] === KIND_RANGED);
  assert.deepEqual(s.viewer.loaded.at(-1), [KIND_RANGED, 3]);
  f = s.frame(B.right);
  assert.deepEqual(f.sounds, []);
});

test("the viewer left loading by something else doesn't keep the tree's buttons", () => {
  for (const loading of [1, 2]) {
    const s = smithy();
    s.cpu.setU8(OBJECT + 0x2c, loading);
    s.frame(CROSS);
    s.cpu.setU8(OBJECT + 0x2c, loading);
    assert.deepEqual(s.frame(CIRCLE).sounds, [3], "○ goes back");
    assert.ok(s.frame().ran, "to the smithy's menu");

    // And the info still shows the weapon.
    s.frame(CROSS);
    s.cpu.setU8(OBJECT + 0x2c, loading);
    s.frame(SQUARE);
    for (let k = 0; k < 30 && !s.viewer.shown; k++) s.frame();
    assert.equal(s.viewer.loaded.length, 1);
    assert.ok(s.viewer.shown);
  }
});

test("a shard has no preview: what it makes is drawn by lot", () => {
  const s = smithy({
    creates: [{ kind: KIND_MELEE, id: 1501, type: GS, create: [[820, 1]] }],
  });
  s.frame(CROSS);
  s.frame(B.up);
  let f = s.frame(SQUARE);
  for (let k = 0; k < 20; k++) f = s.frame();
  assert.deepEqual(s.viewer.loaded, []);
  assert.equal(s.viewer.shown, 0);
  // Its info instead, what it takes by name, with no SELECT to press.
  assert.equal(f.drawn.filter((d) => d.name === "rf_tree_material").length, 1);
  assert.ok(!f.prints.some((p) => p.includes("~B07")));
  assert.deepEqual(s.frame(SELECT).sounds, []);
});

test("the weapon card's rarity colour, slots and sharpness gauge, and the list inside its window", () => {
  const branch = Array.from({ length: 20 }, (_, k) => ({
    id: k + 1,
    name: `Sword ${k + 1}`,
    type: GS,
    rarity: k === 1 ? 9 : 0,
    create: [[100, 1]] as [number, number][],
    ...(k === 1 && { element: [4, 48] as [number, number], defence: 8 }),
    ...(k === 2 && { dual: [0x40, 20, 0x2, 10] as [number, number, number, number] }),
  }));
  const s = smithy({ melee: branch });
  let f = s.frame(CROSS);
  // The card, from the window's top: label, value and line by line, as the game's is.
  const lines = () =>
    f.placed.filter((p) => p.x < 200 && p.y < 230).map((p) => [p.text, p.x, p.y, p.colour]);
  assert.deepEqual(lines(), [
    [": ~C00Sword 1~C00", 44, 36, 5],
    ["Attack:", 16, 64, 5],
    ["100", 79, 64, 0],
    ["Sharpness:", 16, 80, 5],
    ["Affinity:", 16, 96, 5],
    ["10%", 86, 96, 0],
    ["Rarity:", 16, 112, 5],
    ["1", 72, 112, 0],
    ["In your box", 131, 112, 20],
    ["Slots:", 16, 128, 5],
  ]);
  const card = (name: string) => f.drawn.find((d) => d.name === name);
  const piece = card("rf_tree_slots")!.args[0]!;
  assert.deepEqual(
    [s.cpu.u8(piece), s.cpu.u8(piece + 1), s.cpu.u16(piece + 2), s.cpu.u32(piece + 4)],
    [1, KIND_MELEE, 1, 0],
    "the weapon, with nothing in its slots",
  );
  assert.deepEqual(card("rf_tree_gauge")!.args.slice(0, 4), [HUNTER, piece, 96, 79]);
  // An element is green, whichever it is; the name and rarity in the rarity's colour.
  f = s.frame(B.down);
  while (!f.prints.includes(": ~C23Sword 2~C00")) f = s.frame(B.down);
  assert.deepEqual(lines().slice(4, 6), [
    ["Ice Attrib: 480", 16, 96, 3],
    ["Defense+8", 16, 112, 0],
  ]);
  assert.ok(f.placed.some((p) => p.text === "10" && p.colour === 23));
  while (!f.prints.includes(": ~C00Sword 3~C00")) f = s.frame(B.down);
  assert.deepEqual(lines().slice(4, 6), [
    ["Thunder Attrib: 240", 16, 96, 3],
    ["Poison Attrib: 120", 16, 112, 3],
  ]);
  while (!f.prints.includes(": ~C00Sword 1~C00")) f = s.frame(B.down);

  // The last row shown, and everything drawn for it, is above the window's bottom edge.
  for (let k = 0; k < 19; k++) f = s.frame(B.down); // from the first row to the last
  assert.equal(card("rf_box")!.args[2], 11, "the cursor bar on the twelfth row");
  assert.equal(f.box.bottom, 256);
  const edge = f.box.bottom - 8;
  assert.ok(f.box.barBottom <= edge, "the bar");
  for (const d of f.drawn.filter((d) => d.name === "rf_equipment_icon")) {
    assert.ok(d.args[3]! + 16 <= edge, "the icons");
  }
  assert.ok(
    f.rects.every((r) => r.y + r.h <= edge || r.y >= f.box.bottom), // under it, the buttons' strip
    "the lines and scroll bar",
  );

  f = s.frame(B.down);
  assert.ok(f.prints.includes(": ~C00Sword 1~C00"), "round to the first row");

  // A bow has slots and no gauge.
  s.frame(B.l);
  f = s.frame();
  assert.ok(card("rf_tree_slots"));
  assert.equal(card("rf_tree_gauge"), undefined);
});

test("× asks the smithy to improve a weapon, and the tree's back after", () => {
  const s = smithy();
  s.cpu.setU8(OBJECT + 0x22, 1);
  s.frame(CROSS);
  const menu = s.menu();
  s.frame(B.down);
  s.frame(B.down); // Steel Sword, the second of what Iron Sword improves into
  let f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [0]);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 8, "the smithy's question");
  assert.equal(s.cpu.u8(OBJECT + 0x25), 1, "Improve");
  assert.equal(s.cpu.u32(OBJECT + 0x1c), 0, "Iron Sword's slot");
  assert.equal(s.cpu.u32(OBJECT + 0x40), 1, "Steel Sword in its list");
  assert.equal(s.cpu.u32(OBJECT + 0x4c), 9, "the second menu's title, and asking");
  f = s.frame();
  assert.ok(f.ran, "the smithy runs");
  assert.equal(f.drew, 2, "and draws");
  assert.ok(!f.prints.includes("Iron Sword"), "without the tree over it");

  // No: the tree as it was, the menu under it too.
  f = s.frame(CIRCLE);
  assert.ok(f.prints.includes("Iron Sword"));
  assert.equal(f.drew, 0, "without the list the smithy went back to");
  assert.equal(f.drawn.find((d) => d.name === "rf_box")!.args[2], 2, "still on Steel Sword");
  assert.deepEqual(s.menu(), menu);
  assert.deepEqual(s.made, []);

  // Yes: the box has a Steel Sword for its Iron Sword.
  s.frame(CROSS);
  f = s.frame(CROSS);
  assert.equal(f.drew, 0);
  assert.deepEqual(s.made, [5]);
  assert.ok(f.prints.includes("In your box"));
  assert.deepEqual(s.menu(), menu);
  assert.ok(!s.frame().ran, "the tree, not the smithy");
  s.frame(CIRCLE);
  assert.ok(s.frame().ran, "○ goes back to the menu");
});

test("× asks the smithy to create a weapon, unless the box is full", () => {
  const s = smithy();
  s.cpu.setU16(SAVE + 0x342c, 100);
  s.cpu.setU16(SAVE + 0x342e, 1);
  s.frame(CROSS);
  const menu = s.menu();
  let f = s.frame(B.up); // the last row: Lone Blade, only created
  s.frame(CROSS);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 8, "the smithy's question");
  assert.equal(s.cpu.u8(OBJECT + 0x25), 0, "Create");
  assert.equal(s.cpu.u32(OBJECT + 0x40), 1, "after Iron Sword in its class list");
  f = s.frame(CROSS);
  assert.deepEqual(s.made, [9]);
  assert.ok(f.prints.includes("In your box"));
  assert.deepEqual(s.menu(), menu);

  // A box with no free slot: the game's list lets none be picked.
  for (let k = 0; k < 1000; k++) s.cpu.setU8(SAVE + 0x548 + k * 12, 1);
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7]);
  assert.ok(f.prints.includes("Your box is full"));
  assert.deepEqual(s.menu(), menu, "nothing changed");
  f = s.frame(B.up);
  assert.ok(!f.prints.includes("Your box is full"), "until a button's pressed");
  assert.deepEqual(s.made, [9]);
});

test("L and R change the class", () => {
  const s = smithy();
  s.frame(CROSS);
  let f = s.frame(B.r);
  assert.ok(f.prints.some((p) => p.includes("Long Sword")));
  assert.ok(f.prints.includes("Long Iron"));
  f = s.frame(B.l);
  assert.ok(f.prints.includes("Lone Blade"));
});

test("△ changes how a weapon's made: improved, created, or created of other materials", () => {
  const s = smithy({
    melee: MELEE.map((w) => (w.id === 4 ? { ...w, create: [[100, 1]] } : w)),
    creates: [{ kind: KIND_MELEE, id: 4, type: GS, create: [[101, 2]] }],
  });
  s.cpu.setU16(SAVE + 0x342c, 101);
  s.cpu.setU16(SAVE + 0x342e, 2);
  let f = s.frame(CROSS);
  const help = () => f.prints.at(-1)!;
  const needs = () => f.drawn.filter((d) => d.name === "rf_item_icon").map((d) => d.args[0]);
  assert.ok(!help().includes("~B02"), "Iron Sword is only created, of one lot");
  assert.deepEqual(s.frame(TRIANGLE).sounds, []);
  f = s.frame(B.down); // Buster Sword
  assert.deepEqual(needs(), [200], "improved from Iron Sword");
  assert.ok(help().includes("~B02 Create"));
  f = s.frame(TRIANGLE);
  assert.deepEqual([f.sounds, needs()], [[1], [100]]);
  assert.ok(help().includes("~B02 Materials"));
  assert.deepEqual(s.frame(CROSS).sounds, [7], "none of that");
  f = s.frame(TRIANGLE);
  assert.deepEqual(needs(), [101]);
  assert.ok(help().includes("~B02 Improve"));

  // × makes it the way shown, and it's still shown after No.
  s.frame(CROSS);
  assert.equal(s.cpu.u8(OBJECT + 0x25), 0, "Create");
  f = s.frame(CIRCLE);
  assert.deepEqual(needs(), [101]);
  s.frame(CROSS);
  f = s.frame(CROSS);
  assert.deepEqual([s.made, s.madeIn], [[4], [1]], "Iron Sword is still in slot 0");
  f = s.frame(TRIANGLE);
  assert.deepEqual(needs(), [200]);
  s.frame(TRIANGLE);
  s.frame(B.up);
  f = s.frame(B.down);
  assert.deepEqual(needs(), [200], "back to the first that can be made");
});

test("materials in the pouch's slots past 24 count: what they make can be made", () => {
  const recipe = MELEE.map((w) =>
    w.id === 4 ? { ...w, create: [[100, 2]] as [number, number][] } : w,
  );
  const short = smithy({ melee: recipe, tail: [[100, 1]] });
  short.frame(CROSS);
  short.frame(B.down); // Buster Sword
  short.frame(TRIANGLE); // created, of 100
  assert.deepEqual(short.frame(CROSS).sounds, [7], "one short");
  const s = smithy({
    melee: recipe,
    tail: [
      [0, 0],
      [100, 2],
    ],
  });
  s.frame(CROSS);
  s.frame(B.down);
  s.frame(TRIANGLE);
  s.frame(CROSS);
  s.frame(CROSS);
  assert.deepEqual(s.made, [4], "slot 25's two are enough");
});

test("shards are polished from the end of their class's tree", () => {
  const s = smithy({
    creates: [
      { kind: KIND_MELEE, id: 1501, type: GS, create: [[820, 1]] },
      { kind: KIND_MELEE, id: 1504, type: HAMMER, create: [[821, 1]] },
      { kind: KIND_RANGED, id: 1509, type: LBG, create: [[819, 1]] },
    ],
  });
  let f = s.frame(CROSS);
  assert.ok(f.prints.includes("Item 820"));
  assert.ok(!f.prints.some((p) => /Item (821|819)/.test(p)));
  f = s.frame(B.up); // the last row
  assert.ok(f.prints.includes(": ~C15??????~C00"), "the weapon it gives isn't known");
  assert.ok(f.prints.includes("???") && f.prints.includes("1000z"));
  assert.ok(!f.drawn.some((d) => d.name === "rf_tree_slots" || d.name === "rf_tree_gauge"));
  assert.deepEqual(s.frame(CROSS).sounds, [7], "no shard");
  s.frame(SQUARE);
  f = s.frame(SELECT);
  assert.ok(!f.drawn.some((d) => d.name === "rf_tree_card"), "the game has no info on it");
  assert.equal(f.drawn.find((d) => d.name === "rf_tree_material")!.args[2], 820);
  assert.ok(f.prints.at(-1)!.startsWith("~B09 Weapon "), "no pages to turn");
  assert.deepEqual([s.frame(B.right).sounds, s.frame(B.left).sounds], [[], []]);
  s.frame(CIRCLE);

  s.cpu.setU16(SAVE + 0x342c, 820);
  s.cpu.setU16(SAVE + 0x342e, 1);
  s.frame(CIRCLE);
  s.frame(CROSS);
  s.frame(B.up);
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [0]);
  assert.equal(s.cpu.u8(OBJECT + 0x26), 0, "Great and Long Swords' list");
  f = s.frame(CROSS);
  assert.deepEqual(s.made, [1501]);
  assert.ok(f.prints.includes("Item 820"));
  // The Light Bowguns' is in the ranged table.
  s.frame(B.l);
  s.frame(B.l);
  f = s.frame(B.l);
  assert.ok(f.prints.includes("Item 819"));
});

test("a shard's row is named after it whatever its entry takes (a randomfu disc's recipes)", () => {
  const s = smithy({
    creates: [{ kind: KIND_MELEE, id: 1506, type: GS, create: [[300, 1]] }],
  });
  s.frame(CROSS);
  const f = s.frame(B.up);
  assert.ok(f.prints.includes("Item 828"));
  assert.ok(!f.prints.includes("Item 300"));
  assert.deepEqual(
    f.drawn.filter((d) => d.name === "rf_item_icon").map((d) => d.args[0]),
    [300],
    "what it takes",
  );
});

test("a weapon that only improves from another class's is in its own class's tree", () => {
  const s = smithy({
    melee: [
      { id: 1, name: "Iron Sword", type: GS, rarity: 0, into: [4], create: [[100, 1]] },
      { id: 4, name: "Moved Hammer", type: HAMMER, rarity: 1, improve: [[200, 2]] },
    ],
  });
  let f = s.frame(CROSS);
  assert.ok(!f.prints.includes("Moved Hammer"));
  for (let k = 0; k < 4; k++) f = s.frame(B.r);
  assert.ok(f.prints.includes("Moved Hammer"));
  s.frame(CROSS);
  s.frame(CROSS);
  assert.deepEqual([s.made, s.madeIn], [[4], [0]], "from the Iron Sword");
});

test("improving uses up a spare before the equipped weapon", () => {
  const s = smithy();
  // Iron Sword in slots 0 (equipped) and 4.
  s.cpu.setU16(SAVE + 0x44c0, 0);
  s.cpu.setU8(SAVE + 0x548 + 4 * 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 4 * 12 + 1, KIND_MELEE);
  s.cpu.setU16(SAVE + 0x548 + 4 * 12 + 2, 1);
  s.frame(CROSS);
  s.frame(B.down); // Buster Sword
  s.frame(CROSS);
  s.frame(CROSS);
  assert.deepEqual([s.made, s.madeIn], [[4], [4]]);
  // Then the equipped one, the only one left, into a Steel Sword.
  s.cpu.setU16(SAVE + 0x342a, 3);
  s.frame(B.down);
  s.frame(CROSS);
  s.frame(CROSS);
  assert.deepEqual(
    [s.made, s.madeIn],
    [
      [4, 5],
      [4, 0],
    ],
  );
});

test("improving uses up a copy with no decorations before one that has some", () => {
  const s = smithy();
  // Iron Sword in slots 0 (equipped), 4 and 6 (one decoration each, in different sockets) and 7.
  s.cpu.setU16(SAVE + 0x44c0, 0);
  for (const k of [4, 6, 7]) {
    s.cpu.setU8(SAVE + 0x548 + k * 12, 1);
    s.cpu.setU8(SAVE + 0x548 + k * 12 + 1, KIND_MELEE);
    s.cpu.setU16(SAVE + 0x548 + k * 12 + 2, 1);
  }
  s.cpu.setU16(SAVE + 0x548 + 4 * 12 + 6, 950);
  s.cpu.setU16(SAVE + 0x548 + 6 * 12 + 10, 950);
  s.frame(CROSS);
  s.frame(B.down); // Buster Sword
  for (let k = 0; k < 8; k++) s.frame(CROSS);
  assert.deepEqual(s.madeIn, [7, 4, 6, 0]);
});

test("the pips on what a weapon takes follow colour-blind mode", () => {
  const pips = (colourBlind?: number) => {
    const s = smithy({ colourBlind });
    s.frame(CROSS);
    const own = (f: ReturnType<typeof s.frame>) => f.rects.find((r) => r.w === 3 && r.h === 3)!.rgb;
    // Iron Sword takes what there's none of; Buster Sword what there is.
    return [own(s.frame()), own(s.frame(B.down))];
  };
  const own = [0xd23c3c, 0x3cc83c];
  assert.deepEqual(pips(), own, "without it in the blob");
  assert.deepEqual(pips(0), own);
  assert.deepEqual(pips(1), [0xec4c23, 0xb3e2ae]);
  assert.deepEqual(pips(2), [0xff4c4d, 0x5ecf8d]);
});

test("a weapon the game holds back says so, when the hunter has what it takes", () => {
  // G rank's, which the game doesn't list before it opens: in the tree as it's been seen.
  const s = smithy({ locked: (kind, id) => kind === KIND_MELEE && id === 9, seen: [8, 9] });
  s.frame(CROSS);
  s.frame(B.up); // Lone Blade, with none of its material
  let f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7]);
  assert.ok(!f.prints.includes("Not available yet"), "its pip is red");
  assert.ok(!f.prints.some((p) => p.startsWith("Needs")), "created, from nothing");
  s.cpu.setU16(SAVE + 0x342c, 100);
  s.cpu.setU16(SAVE + 0x342e, 1);
  s.frame(CIRCLE);
  s.frame(CROSS);
  s.frame(B.up);
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7]);
  assert.ok(f.prints.includes("Not available yet"));
  assert.deepEqual(s.made, []);
});

test("bowguns and bows: their own tables, created and improved", () => {
  const s = smithy();
  s.cpu.setU16(SAVE + 0x342c, 100);
  s.cpu.setU16(SAVE + 0x342e, 1);
  s.frame(CROSS);
  // Back through the classes: Bow, Heavy Bowgun, Light Bowgun.
  let f = s.frame(B.l);
  assert.deepEqual(
    f.prints.filter((p) => RANGED.some((w) => w.name === p)),
    ["Hunter's Bow", "Longbow"],
  );
  f = s.frame(B.l);
  assert.ok(f.prints.includes("No weapons"));
  f = s.frame(B.l);
  assert.ok(f.prints.includes("Cross Bowgun"));
  assert.ok(!f.prints.includes("In your box"), "the Iron Sword's ID, in the other table");
  assert.ok(
    f.drawn.filter((d) => d.name === "rf_equipment_icon").every((d) => d.args[0] === KIND_RANGED),
  );
  s.frame(CROSS);
  assert.equal(s.cpu.u8(OBJECT + 0x26), 4, "the class list's ranged row");
  f = s.frame(CROSS);
  assert.deepEqual([s.made, s.madeIn], [[1], [1]]);
  assert.equal(s.cpu.u8(SAVE + 0x548 + 12 + 1), KIND_RANGED);
  assert.ok(f.prints.includes("In your box"));

  // The Bow, once the hunter has the one it improves from.
  s.cpu.setU8(SAVE + 0x548 + 24, 1);
  s.cpu.setU8(SAVE + 0x548 + 25, KIND_RANGED);
  s.cpu.setU16(SAVE + 0x548 + 26, 3);
  s.frame(B.r);
  s.frame(B.r);
  f = s.frame(B.down);
  assert.ok(f.prints.includes(": ~C00Longbow~C00"));
  s.frame(CROSS);
  s.frame(CROSS);
  assert.deepEqual(
    [s.made, s.madeIn],
    [
      [1, 4],
      [1, 2],
    ],
  );
});

test("a bowgun's upgrade row is never read, whatever's in it: only bows have one", () => {
  const s = smithy();
  // Junk where the Cross Bowgun's row is: items past the game's last, and itself as what it improves into.
  const row = EXTERNS.rf_tree_ranged_upgrade + 28;
  [65535, 5, 64458, 3, 87, 9, 0, 0, 1].forEach((v, k) => s.cpu.setU16(row + k * 2, v));
  s.cpu.setU8(SAVE + 0x548 + 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 12 + 1, KIND_RANGED);
  s.cpu.setU16(SAVE + 0x548 + 12 + 2, 1);
  s.frame(CROSS);
  s.frame(B.l);
  s.frame(B.l);
  let f = s.frame(B.l);
  const items = (drawn: typeof f.drawn) =>
    drawn
      .filter((d) => d.name === "rf_item_icon" || d.name === "rf_tree_material")
      .map((d) => d.args[d.name === "rf_item_icon" ? 0 : 2]);
  assert.equal(f.prints.filter((p) => p === "Cross Bowgun").length, 1, "not under itself");
  for (let k = 0; k < 4; k++) {
    assert.ok(!f.prints.some((p) => p.includes("Improve")), "no Improve to go to");
    assert.ok(items(f.drawn).every((item) => item === 100));
    f = s.frame(k === 1 ? SQUARE : TRIANGLE);
  }
});

test("× on a bowgun in the box runs the smithy's own Improve for it, and the tree's back after", () => {
  const s = smithy();
  s.cpu.setU8(SAVE + 0x548 + 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 12 + 1, KIND_RANGED);
  s.cpu.setU16(SAVE + 0x548 + 12 + 2, 1);
  s.frame(CROSS);
  s.frame(B.l);
  s.frame(B.l);
  let f = s.frame(B.l);
  assert.ok(f.prints.includes("In your box"));
  const menu = s.menu();
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [0]);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 7, "what Improve shows for it, not the box");
  assert.equal(s.cpu.u8(OBJECT + 0x25), 1, "Improve");
  assert.equal(s.cpu.u32(OBJECT + 0x1c), 1, "the bowgun's slot");
  f = s.frame();
  assert.ok(f.ran, "the smithy runs");
  assert.equal(f.drew, 2, "and draws its own screen");
  // Backing out of its list goes back to the tree, not the box.
  f = s.frame(CIRCLE);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 2);
  assert.ok(f.prints.includes("Cross Bowgun"));
  assert.deepEqual(s.menu(), menu);
  assert.deepEqual(s.made, []);
  // The tree takes ○ again to close, to Weaponcraft's menu.
  f = s.frame(CIRCLE);
  assert.ok(!f.ran);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 2);
  assert.ok(s.frame().ran);
});

test("the model the smithy's own list showed isn't drawn as the tree's after it", () => {
  const s = smithy();
  s.cpu.setU8(SAVE + 0x548 + 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 12 + 1, KIND_RANGED);
  s.cpu.setU16(SAVE + 0x548 + 12 + 2, 1);
  s.frame(CROSS);
  s.frame(B.l);
  s.frame(B.l);
  s.frame(B.l);
  s.frame(SQUARE);
  for (let k = 0; k < 30 && !s.viewer.shown; k++) s.frame();
  s.frame(CROSS);
  s.frame();
  s.cpu.setU8(OBJECT + 0x2b, 0); // the list loads a model by itself
  s.cpu.setU8(OBJECT + 0x2c, 0);
  const shown = s.viewer.shown;
  const f = s.frame(CIRCLE);
  assert.ok(f.prints.includes("Cross Bowgun"), "back in the tree");
  assert.equal(s.viewer.shown, shown);
});

test("no model loads while the hall's second hunter is there, and it does once they've gone", () => {
  let held = true;
  const s = smithy({ held: () => held });
  s.frame(CROSS);
  s.frame(SQUARE);
  let f = s.frame();
  for (let k = 0; k < 30; k++) f = s.frame();
  assert.equal(s.viewer.shown, 0);
  assert.equal(s.cpu.u8(OBJECT + 0x2c), 0, "none asked for");
  // Its stats instead, with SELECT left out.
  const cards = () => f.drawn.filter((d) => d.name === "rf_tree_card").length;
  assert.equal(cards(), 1);
  assert.ok(!f.prints.some((p) => p.includes("~B07")));
  f = s.frame(SELECT);
  assert.deepEqual(f.sounds, []);
  held = false;
  for (let k = 0; k < 30 && !s.viewer.shown; k++) f = s.frame();
  assert.ok(s.viewer.shown);
  assert.equal(cards(), 0);
  // On the stats by choice as another arrives: SELECT waits too, and the choice stays.
  s.frame(SELECT);
  held = true;
  f = s.frame(SELECT);
  assert.deepEqual(f.sounds, []);
  assert.ok(!f.prints.some((p) => p.includes("~B07")));
  held = false;
  f = s.frame();
  assert.equal(cards(), 1);
  assert.ok(f.prints.some((p) => p.includes("~B07 View")));
});

test("the help names what □ opens on: the weapon itself, or its stats if they were last", () => {
  const s = smithy();
  const help = () => s.frame().prints.at(-1)!;
  s.frame(CROSS);
  assert.match(help(), /~B03 View$/);
  s.frame(SQUARE);
  s.frame(SELECT);
  s.frame(SQUARE);
  assert.match(help(), /~B03 Stats$/);
});

test("the help keeps inside the screen: with every button's word in it, the D-pad's goes", () => {
  const sides: number[] = [];
  const s = smithy({
    melee: MELEE.map((w) => (w.id === 4 ? { ...w, create: [[100, 1]] } : w)),
    creates: [{ kind: KIND_MELEE, id: 4, type: GS, create: [[101, 2]] }],
    wishlist: true,
    onSide: (to) => sides.push(to),
  });
  s.cpu.setU16(SAVE + 0x342c, 101);
  s.cpu.setU16(SAVE + 0x342e, 2);
  const help = (pressed: number) => {
    const line = s.frame(pressed).placed.at(-1)!;
    const columns = line.text.replaceAll(/~B\d\d/g, "..").length;
    assert.equal(line.x + columns * 6, 468, "it ends at the windows' right edge");
    assert.ok(line.x >= 14, line.text);
    return line.text;
  };
  assert.match(help(CROSS), /^~B09 Move {2}~B04~B05 Class .*~B06 Favorite$/, "room for all");
  help(B.down); // Buster Sword: three ways to make it
  assert.match(help(TRIANGLE), /^~B04~B05 Class .*~B02 Materials .*~B06 Favorite$/);
  assert.deepEqual(
    sides.slice(-4),
    [1, -1, 1, 2],
    "under the right window, where HUD width puts it",
  );
});

test("× on a bowgun in the box that can be made again makes another; △ goes to its Improve list", () => {
  const s = smithy();
  s.cpu.setU8(SAVE + 0x548 + 12, 1);
  s.cpu.setU8(SAVE + 0x548 + 12 + 1, KIND_RANGED);
  s.cpu.setU16(SAVE + 0x548 + 12 + 2, 1);
  // Cross Bowgun's material.
  s.cpu.setU16(SAVE + 0x342c, 100);
  s.cpu.setU16(SAVE + 0x342e, 1);
  s.frame(CROSS);
  s.frame(B.l);
  s.frame(B.l);
  let f = s.frame(B.l);
  assert.ok(f.prints.includes("In your box"));
  assert.ok(f.prints.at(-1)!.includes("~B02 Upgrade"), "△ to its Improve list");
  f = s.frame(CROSS);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 8, "make this?");
  assert.equal(s.cpu.u8(OBJECT + 0x25), 0, "Create");
  s.frame(CIRCLE);
  s.frame(TRIANGLE);
  s.frame(CROSS);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 7, "what Improve shows for it");
  assert.equal(s.cpu.u8(OBJECT + 0x25), 1);
});

test("SELECT after □ shows the weapon's info beside the tree: its pages, and what it takes by name", () => {
  const s = smithy();
  s.frame(CROSS);
  s.frame(B.down);
  s.frame(SQUARE); // Buster Sword, improved from Iron Sword
  let f = s.frame(SELECT);
  assert.deepEqual(f.sounds, [0]);
  const part = (name: string) => f.drawn.filter((d) => d.name === name).map((d) => d.args);
  /** The weapon the info window's on, and its page. */
  const card = () => {
    const [piece, x, y, page] = part("rf_tree_card")[0]!;
    assert.deepEqual([x, y], [8, 24]);
    return [s.cpu.u16(piece! + 2), page];
  };
  assert.deepEqual(card(), [4, 0]);
  assert.equal(part("rf_box")[0]![2], 1, "the list's beside it, on the weapon");
  assert.ok(f.prints.includes("Steel Sword"));
  assert.ok(part("rf_equipment_icon").every((a) => a[2]! >= 248));
  assert.deepEqual(
    part("rf_tree_frame").map((a) => a.slice(0, 4)),
    [[8, 152, 240, 104]],
    "what it takes, and not the card",
  );
  assert.ok(!f.prints.includes("Attack:"));
  assert.deepEqual(
    part("rf_tree_material").map((a) => a.slice(0, 4)),
    [[16, 184, 200, 2]],
    "what improving into it takes",
  );
  assert.ok(
    f.placed.some((p) => p.x === 16 && p.y === 162 && p.text.endsWith("z")),
    "the zenny",
  );

  // Left and right turn the pages, round; up and down go to the next weapon.
  f = s.frame(B.right);
  assert.deepEqual(card(), [4, 1]);
  f = s.frame(B.right);
  assert.deepEqual(card(), [4, 0]);
  f = s.frame(B.left);
  assert.deepEqual(card(), [4, 1]);
  f = s.frame(B.down);
  assert.deepEqual(card(), [5, 1]);

  // ○ and □ close it, with the tree as it was.
  for (const button of [CIRCLE, SQUARE]) {
    f = s.frame(button);
    assert.deepEqual(f.sounds, [3]);
    assert.ok(!f.ran && f.prints.includes("Steel Sword"));
    assert.deepEqual(part("rf_tree_card"), []);
    assert.ok(f.prints.includes("Attack:"));
    assert.equal(part("rf_box")[0]![2], 2);
    f = s.frame(SQUARE);
    assert.deepEqual(card(), [5, 0], "the info again, from the first page");
  }

  // × makes the weapon from here, and the info's back after.
  s.frame(CROSS);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 8, "the smithy's question");
  f = s.frame(CROSS);
  assert.deepEqual(s.made, [5]);
  assert.deepEqual(card(), [5, 0]);

  // L and R change the class: a Bow's fourth page, and one created.
  s.frame(B.l);
  f = s.frame(B.left);
  assert.deepEqual(card(), [3, 3]);
  assert.deepEqual(part("rf_tree_material")[0]!.slice(2, 4), [101, 1]);
});

test("the card's affinity is the game's, with the hunter's skills", () => {
  const shown = (affinity: number) => {
    const f = smithy({ affinity }).frame(CROSS);
    const label = f.placed.find((p) => p.text === "Affinity:");
    return f.placed.find((p) => p.y === label?.y && p.text.endsWith("%"))?.text;
  };
  assert.equal(shown(0), "10%");
  assert.equal(shown(15), "25%");
  assert.equal(shown(-10), "0%");
  assert.equal(shown(-30), "-20%");
});

/** An EBOOT with the Create screen's and the card's routines at their EU places. */
function screenEboot(change: (put: (at: number, words: readonly number[]) => void) => void) {
  const vaddr = 0x08804000;
  const code = 0x100;
  const size = 0x40000;
  const elf = Buffer.alloc(code + size);
  elf.writeUInt32LE(0x464c457f, 0);
  elf.writeUInt32LE(0x34, 0x1c);
  elf.writeUInt16LE(1, 0x2c);
  elf.writeUInt32LE(1, 0x34);
  elf.writeUInt32LE(code, 0x38);
  elf.writeUInt32LE(vaddr, 0x3c);
  elf.writeUInt32LE(size, 0x44);
  const put = (at: number, words: readonly number[]) =>
    words.forEach((w, k) => elf.writeUInt32LE(w >>> 0, code + at - vaddr + k * 4));
  put(EXTERNS.rf_tree_title_bar, TITLE_BAR_SIGNATURE);
  put(EXTERNS.rf_tree_frame, FRAME_SIGNATURE);
  put(EXTERNS.rf_tree_zenny, ZENNY_SIGNATURE);
  put(EXTERNS.rf_tree_pages, PAGES_SIGNATURE);
  put(EXTERNS.rf_tree_gauge, GAUGE_SIGNATURE);
  put(EXTERNS.rf_tree_slots, SLOTS_SIGNATURE);
  put(0x08830354, RARITY_SIGNATURE);
  put(EXTERNS.rf_tree_material, MATERIAL_SIGNATURE);
  put(EXTERNS.rf_equipment_icon, EQUIPMENT_ICON_SIGNATURE);
  put(CARD.window, CARD_WINDOW_SIGNATURE);
  put(CARD.window + 0x16c, [jalTo(EXTERNS.rf_tree_card_pages)]);
  put(CARD.attributes, ATTRIBUTES_SIGNATURE);
  put(CARD.attributes + 0x5c, [jalTo(EXTERNS.rf_tree_keep)]);
  put(CARD.attributes + 0x6c, [jalTo(EXTERNS.rf_tree_hold)]);
  put(CARD.attributes + 0x88, [jalTo(EXTERNS.rf_tree_read)]);
  put(CARD.attributes + 0x16c, [jalTo(EXTERNS.rf_tree_scale)]);
  put(CARD.attributes + 0x190, [jalTo(EXTERNS.rf_tree_restore)]);
  put(CARD.affinity, AFFINITY_SIGNATURE);
  put(CARD.affinity + 0x84, [jalTo(EXTERNS.rf_tree_keen)]);
  put(CARD.affinity + 0xa0, [jalTo(EXTERNS.rf_tree_special)]);
  change(put);
  return elf;
}

const CARD = { window: 0x08830078, attributes: 0x088232a0, affinity: 0x088226f0 };

test("the finder: the game's drawing routines, and what its card calls", () => {
  const found = findScreenParts(screenEboot(() => {}));
  assert.ok(typeof found !== "string", String(found));
  const names = [
    ...["title_bar", "frame", "zenny", "pages", "gauge", "slots", "rarity_colour", "card"],
    ...["card_pages", "material", "keep", "hold", "read", "scale", "restore", "keen", "special"],
  ].map((name) => `rf_tree_${name}`);
  assert.deepEqual(Object.keys(found).sort(), [...names, "rf_equipment_icon"].sort());
  for (const [name, at] of Object.entries(found)) {
    assert.equal(at, EXTERNS[name as keyof typeof EXTERNS], name);
  }
  // A call that isn't one where it's expected, or a routine that's another's.
  for (const at of [
    CARD.window + 0x16c,
    CARD.attributes + 0x190,
    CARD.affinity + 0x84,
    CARD.affinity + 0xa0,
    EXTERNS.rf_tree_gauge,
    EXTERNS.rf_tree_title_bar,
    EXTERNS.rf_tree_material,
  ]) {
    const other = screenEboot((put) => put(at, [0x03e00008]));
    assert.equal(typeof findScreenParts(other), "string", at.toString(16));
  }
});

test("Japanese names are cut between characters, two columns each", () => {
  const name = "アイアンストライク改と大剣の長い名前";
  const s = smithy({ melee: [{ id: 1, name, type: GS, rarity: 0, create: [[100, 1]] }] });
  const f = s.frame(CROSS);
  const texts = f.prints.map((p) => Buffer.from(p, "latin1").toString("utf8"));
  const shown = texts.filter((p) => p.includes("アイ"));
  // The list's row has 30 columns, the card 21.
  assert.deepEqual(shown, [name.slice(0, 15), `: ~C00${name.slice(0, 10)}~C00`]);
});

test("the first menu's other rows are the game's", () => {
  const s = smithy();
  s.cpu.setU8(OBJECT + 0x21, 1);
  s.cpu.setU8(OBJECT + 0x24, 1); // Armorcraft
  for (const pressed of [CROSS, 0]) {
    const f = s.frame(pressed);
    assert.ok(f.ran && f.drew === 2);
    assert.deepEqual(f.prints, []);
  }
  assert.equal(s.cpu.u8(OBJECT + 0x21), 2, "its own second menu");
});
