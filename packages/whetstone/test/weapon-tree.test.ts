import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { assembleHooks } from "../src/patches/game-hooks.js";
import { jalTo } from "../src/patches/mips.js";
import { EQUIPMENT_ICON_SIGNATURE } from "../src/patches/hud-text.js";
import {
  AFFINITY_SIGNATURE,
  ATTRIBUTES_SIGNATURE,
  BUILDER_CODE,
  CARD_WINDOW_SIGNATURE,
  CLASS_ROWS,
  DRAW_CODE,
  FRAME_SIGNATURE,
  GAUGE_SIGNATURE,
  KIND_MELEE,
  KIND_RANGED,
  MATERIAL_SIGNATURE,
  MELEE_CREATES,
  PAGES_SIGNATURE,
  POLL_CODE,
  RANGED_CREATES,
  RARITY_SIGNATURE,
  RUN_CODE,
  RUN_END,
  SLOTS_SIGNATURE,
  STEP_CODE,
  TASK_CODE,
  TITLE_BAR_SIGNATURE,
  ZENNY_SIGNATURE,
  findScreenParts,
  findWeaponTreeSites,
  weaponTreeObjects,
} from "../src/patches/weapon-tree.js";
import {
  ARMOR_BUILDER_CODE,
  PART_KINDS,
  findArmorBuilder,
  newGearObjects,
} from "../src/patches/new-gear.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { Cpu } from "./mips-cpu.js";

/** Where the Create list's builder has the code the finder reads. */
const BUILDER = 0x09aa4110;

/** An overlay with the smithy's code at its EU places and the town's call of its task. */
function lobby(): { overlay: LoadedOverlay; task: number; call: number } {
  const base = 0x09a50000;
  const buf = Buffer.alloc(0xc0000);
  const put = (vaddr: number, words: readonly number[]) =>
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, vaddr - base + k * 4));
  const task = 0x09aa1a18 - 0x20000;
  const run = task + 0x158;
  put(task, TASK_CODE);
  put(task + 0xc0, [jalTo(run)]);
  put(run, RUN_CODE);
  for (const { at, words } of Object.values(STEP_CODE)) put(run + at, words);
  // `list`, where the steps call it, and the Create list's builder it calls.
  put(EXTERNS.rf_tree_list + 0x80, [jalTo(BUILDER - 0x110)]);
  put(BUILDER, BUILDER_CODE);
  Buffer.from(CLASS_ROWS).copy(buf, 0x09b078f0 - base);
  put(0x09a7ea20 - 0x20000, POLL_CODE);
  // The smithy's drawing is where the run's end calls it.
  put(run + RUN_END.at, RUN_END.words);
  put(EXTERNS.rf_tree_draw, DRAW_CODE);
  const call = 0x09a7ab84 - 0x20000;
  put(call, [jalTo(task)]);
  const overlay = {
    index: 0,
    ovl: { reader: { buf }, loadBase: base },
  } as unknown as LoadedOverlay;
  return { overlay, task, call };
}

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
    "rf_tree_first",
    "rf_tree_class",
    "rf_tree_list",
    "rf_tree_viewer",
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
  const classes = lobby();
  classes.overlay.ovl.reader.buf[0x09b078f0 - 0x09a50000] = 1;
  assert.equal(typeof findWeaponTreeSites(classes.overlay), "string");
  // A second call of the task: which the town's is isn't known.
  const two = lobby();
  two.overlay.ovl.reader.buf.writeUInt32LE(jalTo(two.task), 0x100);
  assert.equal(typeof findWeaponTreeSites(two.overlay), "string");
});

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const OBJECT = 0x09b10000;
const PRINTER = 0x08b10000;
const HUD = 0x08b20000;
const PAD = 0x08b30000;
const HUNTER = 0x08b40000;
const COLOUR_BLIND = 0x08b50000;
const TABLES = 0x08c00000;
const NAMES = 0x08d00000;
const EXTERNS = {
  rf_tree_smithy: 0x09aa1a18,
  rf_tree_trigger: 0x0884fb6c,
  rf_tree_pad: 0x089cc438,
  rf_tree_sfx: 0x09a7ba50,
  rf_tree_hud: 0x089cbbec,
  rf_tree_list: 0x09aa2408,
  rf_tree_viewer: 0x09a85b08,
  rf_tree_choose: 0x09aa3958,
  rf_tree_target: 0x09aa51f0,
  rf_tree_creatable: 0x0885dfa0,
  rf_tree_draw: 0x09a80560,
  rf_tree_draw_over: 0x09a80968,
  rf_tree_first: 0x09aa23f0,
  rf_tree_class: 0x0885cd18,
  rf_tree_create: TABLES,
  rf_tree_melee_upgrade: TABLES + 0x10000,
  rf_tree_ranged_upgrade: TABLES + 0x20000,
  rf_tree_melee_values: TABLES + 0x30000,
  rf_tree_ranged_values: TABLES + 0x40000,
  rf_tree_model_type: TABLES + 0x50000,
  rf_tree_class_mods: TABLES + 0x51000,
  rf_tree_dual: TABLES + 0x53000,
  rf_tree_melee_name: 0x08851540,
  rf_tree_ranged_name: 0x0885156c,
  rf_tree_item_name: 0x08851528,
  rf_fill: 0x0882d8dc,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_box: 0x0882f580,
  rf_item_icon: 0x0882e2c0,
  rf_equipment_icon: 0x08831338,
  rf_tree_title_bar: 0x08830fac,
  rf_tree_frame: 0x0882dca0,
  rf_tree_zenny: 0x0883e400,
  rf_tree_pages: 0x08837d54,
  rf_tree_gauge: 0x08821080,
  rf_tree_slots: 0x088229b8,
  rf_tree_rarity_colour: 0x088303a0,
  rf_tree_card: 0x08830078,
  rf_tree_card_pages: 0x088303e8,
  rf_tree_material: 0x088380b4,
  rf_tree_keep: 0x08821890,
  rf_tree_hold: 0x08821a10,
  rf_tree_read: 0x08823174,
  rf_tree_scale: 0x088da740,
  rf_tree_restore: 0x08821924,
  rf_tree_keen: 0x08822990,
  rf_tree_special: 0x088da398,
};
/** Armorcraft's, for new gear. */
const NEW_GEAR_EXTERNS = {
  rf_new_armor_create: TABLES + 0x60000,
  rf_new_armor_flags: 0x0885dc30,
  rf_new_part_kinds: TABLES + 0x5f000,
};
/** Where new gear's fields are in Whetstone's save data. */
const NEW_SEEDED = 0x8d8;
const NEW_WEAPONS = NEW_SEEDED + 1;
const NEW_ARMOR = NEW_WEAPONS + 192;
/** The ranged weapons' bits follow the melee's 1,150 and their 10 shards'. */
const RANGED_BITS = 1160;
interface Armor {
  /** Its box kind: 1 Helmet, 2 Plate, 3 Gauntlets, 4 Waist, 0 Leggings. */
  kind: number;
  id: number;
  name: string;
  /** Who wears it, as the game's flags: 1 and 2 the sexes, 4 Blademaster, 8 Gunner. */
  wearers?: number;
}
const SELECT = 0x0001;
const B = { up: 0x10, right: 0x20, down: 0x40, left: 0x80, l: 0x100, r: 0x200 };
const CROSS = 0x4000;
const CIRCLE = 0x2000;
const SQUARE = 0x8000;
const TRIANGLE = 0x1000;

/** Classes (the game's WepTypeID). */
const GS = 0;
const HAMMER = 2;
const LBG = 5;
const LS = 7;
const BOW = 10;

interface Weapon {
  id: number;
  name: string;
  type: number;
  /** The record's rarity: one under what the game shows. */
  rarity: number;
  into?: number[];
  /** Its create entry's materials. */
  create?: [number, number][];
  /** What improving into it takes. */
  improve?: [number, number][];
  /** Its element as the game reads it: the code from 0 (Fire), the value over 10. */
  element?: [number, number];
  /** Or two, as the dual-element table has them: a flag and the value over 10 each. */
  dual?: [number, number, number, number];
  defence?: number;
}

/**
 * Great Swords: Iron (1) into Buster (4) and Steel (5); Steel into Long
 * Sword Dark (8); Bone (3) also into Buster (an alias under it). A Great
 * Sword that improves from nothing and into nothing (9) goes last. Weapon 10
 * is one the disc names "dummy", which the tree leaves out.
 */
const MELEE: Weapon[] = [
  { id: 1, name: "Iron Sword", type: GS, rarity: 0, into: [4, 5], create: [[100, 1]] },
  { id: 3, name: "Bone Blade", type: GS, rarity: 0, into: [4], create: [[101, 3]] },
  { id: 4, name: "Buster Sword", type: GS, rarity: 1, improve: [[200, 2]] },
  { id: 5, name: "Steel Sword", type: GS, rarity: 1, into: [8], improve: [[200, 2]] },
  { id: 8, name: "Dark Long", type: LS, rarity: 2, improve: [[200, 2]] },
  { id: 9, name: "Lone Blade", type: GS, rarity: 1, create: [[100, 1]] },
  { id: 6, name: "Long Iron", type: LS, rarity: 0, create: [[100, 2]] },
  { id: 10, name: "dummy", type: GS, rarity: 0, into: [4], create: [[100, 1]] },
];
/** The ranged table's, whose IDs are the melee's too: a Bowgun, and a Bow that improves into another. */
const RANGED: Weapon[] = [
  { id: 1, name: "Cross Bowgun", type: LBG, rarity: 0, create: [[100, 1]] },
  { id: 3, name: "Hunter's Bow", type: BOW, rarity: 0, into: [4], create: [[101, 1]] },
  { id: 4, name: "Longbow", type: BOW, rarity: 1, improve: [[200, 2]] },
];

/** The blob with the tree, its hook, and the town's call of the smithy's task, in a CPU. */
function smithy(
  options: {
    melee?: Weapon[];
    locked?: (kind: number, id: number) => boolean;
    /** More create entries: shards (an ID past the table), and second entries. */
    creates?: { kind: number; id: number; type: number; create: [number, number][] }[];
    /** What the hunter's skills add to a weapon's affinity. */
    affinity?: number;
    /** Colour-blind mode's setting, when it's in the blob. */
    colourBlind?: number;
    /** New gear in the blob: the armor's create entries, and its save byte saying what's seeded. */
    newGear?: { armor?: Armor[]; seeded?: number; tree?: boolean };
    /**
     * The weapons the save has as seen, by their bit (a ranged one's from RANGED_BITS): by default
     * Dark Long and Longbow, which nothing else reveals at the start.
     */
    seen?: number[];
    /** Create entries the game doesn't list (yet), by table (0 armor, 1 weapons). */
    unlisted?: (table: number, entry: number) => boolean;
  } = {},
) {
  const MELEE_TABLE = options.melee ?? MELEE;
  const calls = [
    { call: 0x09a7ab84, target: EXTERNS.rf_tree_smithy },
    { call: 0x09aa23c0, target: EXTERNS.rf_tree_draw },
    { call: 0x09aa23cc, target: EXTERNS.rf_tree_draw_over },
  ];
  const blob = linkBlob(
    [
      ...decodeObjects(RUNTIME_OBJECTS),
      ...(options.newGear?.tree === false ? [] : weaponTreeObjects()),
      ...(options.newGear ? newGearObjects() : []),
    ],
    BLOB,
    {
      ...EXTERNS,
      ...(options.colourBlind == null ? {} : { rf_colour_blind: COLOUR_BLIND }),
      ...(options.newGear ? NEW_GEAR_EXTERNS : {}),
    },
    Infinity,
    {},
  );
  const cpu = new Cpu();
  cpu.native.set(COLOUR_BLIND, () => options.colourBlind!);
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(HOOKS, BLOB, [], undefined, undefined, [], calls);
  cpu.load(HOOKS, hooks.code);
  const arg = (k: number) => cpu.reg[4 + k]! >>> 0;
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_tree_hud, HUD);
  cpu.setU32(EXTERNS.rf_tree_pad, PAD);
  cpu.setU8(HUD + 0x534, 10);
  cpu.setU32(HUD + 0x530, HUNTER);
  cpu.setU8(PRINTER + 0x12f, 3);
  // The EBOOT's tables: each weapon's record (its model is its ID; the price 1000, so 500 to
  // make; attack 100), its model's class, its upgrade row and create entry. Every
  // class's multiplier is 100%.
  const names = { [KIND_MELEE]: new Map<number, number>(), [KIND_RANGED]: new Map() };
  let text = NAMES;
  const string = (s: string) => {
    cpu.write(text, Buffer.from(`${s}\0`, "utf8"));
    text += 64;
    return text - 64;
  };
  const tables = [
    {
      kind: KIND_MELEE,
      weapons: MELEE_TABLE,
      records: EXTERNS.rf_tree_melee_values,
      bytes: 24,
      attack: 10,
      upgrade: EXTERNS.rf_tree_melee_upgrade,
      model: 0,
      create: 0,
      creates: MELEE_CREATES,
    },
    {
      kind: KIND_RANGED,
      weapons: RANGED,
      records: EXTERNS.rf_tree_ranged_values,
      bytes: 28,
      attack: 8,
      upgrade: EXTERNS.rf_tree_ranged_upgrade,
      model: 200,
      create: MELEE_CREATES,
      creates: RANGED_CREATES,
    },
  ] as const;
  /** The create table's entries, by index. */
  const creates = new Map<
    number,
    { kind: number; id: number; type: number; create: [number, number][] }
  >();
  let duals = EXTERNS.rf_tree_dual;
  for (const t of tables) {
    let create: number = t.create;
    for (const w of t.weapons) {
      const record = t.records + w.id * t.bytes;
      cpu.setU16(record, t.model + w.id);
      cpu.setU8(record + 2, w.rarity);
      cpu.setU32(record + 4, 1000);
      cpu.setU16(record + t.attack, 100);
      cpu.setU8(EXTERNS.rf_tree_model_type + t.model + w.id, w.type);
      if (w.dual) {
        [w.id, ...w.dual].forEach((v, k) => cpu.setU16(duals + k * 2, v));
        duals += 10;
      }
      const row = t.upgrade + w.id * 28;
      (w.improve ?? []).forEach(([item, n], k) => {
        cpu.setU16(row + k * 4, item);
        cpu.setU16(row + k * 4 + 2, n);
      });
      (w.into ?? []).forEach((id, k) => cpu.setU16(row + 16 + k * 2, id));
      if (w.create) {
        creates.set(create++, { ...w, create: w.create, kind: t.kind });
      }
      names[t.kind].set(w.id, string(w.name));
    }
    for (const w of options.creates ?? []) if (w.kind === t.kind) creates.set(create++, w);
    assert.ok(create < t.create + t.creates);
  }
  for (const [k, w] of creates) {
    const entry = EXTERNS.rf_tree_create + k * 26;
    cpu.setU16(entry + 2, w.id);
    w.create.forEach(([item, n], i) => {
      cpu.setU16(entry + 4 + i * 4, item);
      cpu.setU16(entry + 6 + i * 4, n);
    });
  }
  for (let t = 0; t < 11; t++) cpu.setU32(EXTERNS.rf_tree_class_mods + t * 4, 100);
  // The save: Iron Sword in the equipment box, 3 of item 200 in the Item Box, zenny.
  cpu.setU8(SAVE + 0x548, 1);
  cpu.setU8(SAVE + 0x548 + 1, KIND_MELEE);
  cpu.setU16(SAVE + 0x548 + 2, 1);
  cpu.setU16(SAVE + 0x3428, 200);
  cpu.setU16(SAVE + 0x3428 + 2, 3);
  cpu.setU32(SAVE + 0x696f0, 5000);
  // The smithy's object: running, the first menu's cursor on Weaponcraft.
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 1);
  cpu.setU8(OBJECT + 0x23, 1);
  cpu.setU8(OBJECT + 0x24, 0);
  cpu.setU8(OBJECT + 0x27, 3);
  // The hunter, a man, as the object's first word has it.
  cpu.setU32(OBJECT, HUNTER);
  const armor = options.newGear?.armor ?? [];
  const armorNames = armor.map((a) => string(a.name));
  armor.forEach((a, k) => {
    const entry = NEW_GEAR_EXTERNS.rf_new_armor_create + k * 26;
    cpu.setU8(entry, a.kind);
    cpu.setU16(entry + 2, a.id);
    cpu.setU16(entry + 4, 300);
    cpu.setU16(entry + 6, 1);
  });
  PART_KINDS.forEach((kind, k) => cpu.setU8(NEW_GEAR_EXTERNS.rf_new_part_kinds + k, kind));
  cpu.native.set(NEW_GEAR_EXTERNS.rf_new_armor_flags, () => {
    const a = armor.find((p) => p.kind === cpu.u8(arg(1) + 1) && p.id === cpu.u16(arg(1) + 2));
    assert.ok(a, "a piece of the table's");
    return a.wearers ?? 15;
  });
  cpu.native.set(EXTERNS.rf_tree_melee_name, () => names[KIND_MELEE].get(arg(1)) ?? 0);
  cpu.native.set(EXTERNS.rf_tree_ranged_name, () => names[KIND_RANGED].get(arg(1)) ?? 0);
  const items = new Map<number, number>();
  cpu.native.set(EXTERNS.rf_tree_item_name, () => {
    if (!items.has(arg(1))) items.set(arg(1), string(`Item ${arg(1)}`));
    return items.get(arg(1))!;
  });
  cpu.native.set(EXTERNS.rf_tree_class, () => {
    const w = [...creates.values()].find((c) => c.kind === arg(1) && c.id === arg(2));
    assert.ok(w, "asked of a create entry's");
    return w.type;
  });
  cpu.native.set(EXTERNS.rf_tree_first, () => {
    cpu.setU8(OBJECT + 0x27, 3);
    return 0;
  });

  let buttons = 0;
  let smithyRuns = 0;
  const sounds: number[] = [];
  const prints: string[] = [];
  /** Where each was printed, and the colour it started in. */
  const placed: { text: string; x: number; y: number; colour: number }[] = [];
  let fills = 0;
  /** Each fill's rect and colour (0xrrggbb). */
  const rects: { x: number; y: number; w: number; h: number; rgb: number }[] = [];
  /** The game's drawing routines called, by name, with their arguments after the HUD. */
  const drawn: { name: string; args: number[] }[] = [];
  /** Where the list window and its cursor bar end. */
  let box = { bottom: 0, barBottom: 0 };
  const onTreeLayer = () => {
    assert.equal(arg(0), HUD);
    // Over the smithy's windows, under the game's cards; new gear's badges on the smithy's menus a layer under.
    assert.ok([13, ...(options.newGear ? [12] : [])].includes(cpu.u8(HUD + 0x534)));
  };
  for (const name of [
    "rf_box",
    "rf_item_icon",
    "rf_equipment_icon",
    "rf_tree_title_bar",
    "rf_tree_frame",
    "rf_tree_zenny",
    "rf_tree_pages",
    "rf_tree_gauge",
    "rf_tree_slots",
    "rf_tree_card",
    "rf_tree_material",
  ] as const) {
    cpu.native.set(EXTERNS[name], () => {
      onTreeLayer();
      drawn.push({ name, args: [1, 2, 3, 4, 5].map(arg) });
      if (name === "rf_box") {
        const [y, h, barY, barH] = [2, 6, 30, 34].map((k) => cpu.u16(arg(1) + k));
        box = { bottom: y! + h!, barBottom: barY! + arg(3) * 16 + barH! };
      }
      return 0;
    });
  }
  // The info window's pages: two, and a ranged weapon's shots or coatings.
  cpu.native.set(EXTERNS.rf_tree_card_pages, () => {
    assert.deepEqual([arg(0), arg(2), arg(3)], [HUD, 0, 0]);
    return cpu.u8(arg(1) + 1) === KIND_RANGED ? 4 : 2;
  });
  // The card's attributes: the hunter holds the piece while they're read.
  let holding = 0;
  const weaponOf = (id: number, kind: number) =>
    tables.find((t) => t.kind === kind)!.weapons.find((w) => w.id === id)!;
  cpu.native.set(EXTERNS.rf_tree_keep, () => {
    assert.deepEqual([arg(0), arg(1), holding], [HUD, HUNTER, 0]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_hold, () => {
    assert.deepEqual([arg(0), arg(1)], [HUD, HUNTER]);
    holding = arg(2);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_read, () => {
    const [hud, hunter, piece, value, code, defence] = [0, 1, 2, 3, 4, 5].map(arg);
    assert.deepEqual([hud, hunter, piece], [HUD, HUNTER, holding]);
    const w = weaponOf(cpu.u16(piece! + 2), cpu.u8(piece! + 1));
    cpu.setU16(code!, (w.element?.[0] ?? -1) & 0xffff);
    if (w.element) cpu.setU16(value!, w.element[1]);
    cpu.setU16(defence!, (w.defence ?? 0) & 0xffff);
    return 0;
  });
  // A skill that raises it by a fifth.
  cpu.native.set(EXTERNS.rf_tree_scale, () => {
    assert.ok(arg(0) === HUNTER && holding);
    return Math.trunc(arg(2) * 1.2);
  });
  // Its affinity, 10% and the hunter's skills: the game shows none at 0.
  const affinity = () => {
    assert.ok(holding, "the hunter holds it");
    return 10 + (options.affinity ?? 0);
  };
  cpu.native.set(EXTERNS.rf_tree_keen, () => {
    assert.deepEqual([arg(0), arg(1)], [HUD, HUNTER]);
    return affinity() ? 1 : 0;
  });
  cpu.native.set(EXTERNS.rf_tree_special, () => {
    assert.deepEqual([arg(0), arg(1)], [HUNTER, 8]);
    return affinity();
  });
  cpu.native.set(EXTERNS.rf_tree_restore, () => {
    assert.deepEqual([arg(0), arg(1)], [HUD, HUNTER]);
    holding = 0;
    return 0;
  });
  // The game's text colours by rarity, from 1.
  cpu.native.set(EXTERNS.rf_tree_rarity_colour, () => [0, 0, 0, 3, 15, 4, 6, 2, 24, 23][arg(1)]!);
  cpu.native.set(EXTERNS.rf_tree_trigger, () => {
    assert.equal(arg(0), PAD);
    return buttons;
  });
  // What the smithy's steps call, as far as the tree needs it.
  const LIST = OBJECT + 0x6c;
  const TARGETS = OBJECT + 0x4f3c;
  const made: number[] = [];
  const madeIn: number[] = [];
  let drew = 0;
  for (const name of ["rf_tree_draw", "rf_tree_draw_over"] as const) {
    cpu.native.set(EXTERNS[name], () => {
      assert.equal(arg(0), OBJECT);
      drawn.push({ name, args: [] });
      drew++;
      return 0;
    });
  }
  const held = (item: number) =>
    cpu.u16(SAVE + 0x3428) === item
      ? cpu.u16(SAVE + 0x342a)
      : cpu.u16(SAVE + 0x342c) === item
        ? cpu.u16(SAVE + 0x342e)
        : 0;
  const creatable = (entry: number) => {
    const w = creates.get(entry);
    return !!w && w.create.every(([item, n]) => held(item) >= n) && !options.locked?.(w.kind, w.id);
  };
  const slotUsed = (k: number) => cpu.u8(SAVE + 0x548 + k * 12) !== 0;
  const free = () => Array.from({ length: 1000 }, (_, k) => k).find((k) => !slotUsed(k)) ?? -1;
  const setList = (
    at: number,
    list: { kind: number; id: number; entry: number; grey?: boolean }[],
  ) => {
    cpu.setU32(OBJECT + 0x10, at);
    cpu.setU32(OBJECT + 0x48, list.length);
    list.forEach(({ kind, id, entry, grey }, k) => {
      cpu.setU32(at + k * 16, 500);
      cpu.setU16(at + k * 16 + 8, grey ? 1 : 0);
      cpu.setU16(at + k * 16 + 10, kind);
      cpu.setU16(at + k * 16 + 12, id);
      cpu.setU16(at + k * 16 + 14, entry);
    });
  };
  /** Armorcraft's list: the part's listed pieces a man wears, the Blademaster's, Gunner's or both. */
  const armorList = () => {
    const kind = PART_KINDS[cpu.u8(OBJECT + 0x26)];
    const who = [12, 4, 8][cpu.u8(OBJECT + 0x30)]!;
    setList(
      LIST,
      armor
        .map((a, entry) => ({ ...a, entry }))
        .filter((a) => a.kind === kind && !options.unlisted?.(0, a.entry))
        .filter((a) => ((a.wearers ?? 15) & who) !== 0 && ((a.wearers ?? 15) & 1) !== 0),
    );
    // Each row's name, as the game's text.
    for (let k = 0; k < cpu.u32(OBJECT + 0x48); k++) {
      cpu.setU32(LIST + k * 16 + 4, armorNames[cpu.u16(LIST + k * 16 + 14)]!);
    }
    cpu.setU16(OBJECT + 0x34, Math.ceil(cpu.u32(OBJECT + 0x48) / 8));
  };
  cpu.native.set(EXTERNS.rf_tree_creatable, () => {
    if (options.unlisted?.(arg(1), arg(2))) return 0;
    if (arg(1) === 0) return arg(2) < armor.length ? 1 : 0;
    assert.equal(arg(1), 1);
    return creatable(arg(2)) ? 2 : 1;
  });
  cpu.native.set(EXTERNS.rf_tree_list, () => {
    assert.equal(arg(0), OBJECT);
    if (cpu.u8(OBJECT + 0x25) === 1) return 0; // Improve's is the box
    if (cpu.u8(OBJECT + 0x24) === 1) {
      armorList();
      return 0;
    }
    const row = cpu.u8(OBJECT + 0x26);
    const types = CLASS_ROWS.slice(row * 2, row * 2 + 2);
    const list = [...creates]
      .map(([entry, w]) => ({ ...w, entry, grey: free() < 0 }))
      .filter((w) => (row === 4 ? w.kind === KIND_RANGED : types.includes(w.type)))
      .filter((w) => creatable(w.entry));
    setList(LIST, list);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_viewer, () => 0);
  cpu.native.set(EXTERNS.rf_tree_choose, () => {
    if (cpu.u8(OBJECT + 0x25) !== 1) return 0;
    const slot = SAVE + 0x548 + cpu.u32(OBJECT + 0x1c) * 12;
    const kind = cpu.u8(slot + 1);
    const id = cpu.u16(slot + 2);
    const into = tables.find((t) => t.kind === kind)!.weapons.find((w) => w.id === id)?.into ?? [];
    setList(
      TARGETS,
      into.map((t) => ({ kind, id: t, entry: t })),
    );
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_target, () => 0);
  // The task: its steps, then the two draw calls the blob takes.
  const STEPS = EXTERNS.rf_tree_smithy + 0x158;
  cpu.load(EXTERNS.rf_tree_smithy, [
    0x27bdfff0, // addiu $sp, $sp, -16
    0xafbf000c, // sw $ra, 12($sp)
    0xafb00000, // sw $s0, 0($sp)
    0x00808021, // move $s0, $a0
    jalTo(STEPS),
    0,
    0x02002021, // move $a0, $s0
    jalTo(hooks.calls[1]!),
    0x24050001, // li $a1, 1
    0x02002021,
    jalTo(hooks.calls[2]!),
    0x24050002,
    0x8fbf000c, // lw $ra, 12($sp)
    0x8fb00000,
    0x03e00008, // jr $ra
    0x27bd0010,
  ]);
  cpu.native.set(STEPS, () => {
    assert.equal(arg(0), OBJECT);
    smithyRuns++;
    // × goes from the first menu to the second, ○ back.
    const at = cpu.u8(OBJECT + 0x21);
    if (at === 1 && buttons & CROSS) {
      cpu.setU8(OBJECT + 0x21, 2);
      cpu.setU8(OBJECT + 0x25, 0);
      cpu.setU8(OBJECT + 0x27, 2);
      cpu.setU32(OBJECT + 0x4c, cpu.u32(OBJECT + 0x4c) | 1);
    } else if (at === 2) {
      assert.notEqual(cpu.u8(OBJECT + 0x24), 0, "Weaponcraft's is the tree's");
    } else if (at === 3 && buttons & CROSS) {
      // A part's list: its windows slide in.
      assert.ok(cpu.u8(OBJECT + 0x26) < 5, "a part the game has");
      cpu.setU8(OBJECT + 0x21, 6);
      cpu.setU8(OBJECT + 0x18, 6);
      cpu.setU32(OBJECT + 0x40, 0);
      cpu.setU16(OBJECT + 0x32, 0);
      armorList();
    } else if (at === 7 && buttons & CIRCLE) {
      cpu.setU8(OBJECT + 0x21, 6);
    } else if (at === 6 && buttons & CIRCLE) {
      // Improve's box goes back to the second menu, Create's list to the class list.
      cpu.setU8(OBJECT + 0x21, cpu.u8(OBJECT + 0x25) === 1 ? 2 : 3);
    }
    // "Make this?": × makes the list's weapon, in its slot or a free one; ○ doesn't.
    if (cpu.u8(OBJECT + 0x21) === 8 && buttons & (CROSS | CIRCLE)) {
      const improve = cpu.u8(OBJECT + 0x25) === 1;
      if (buttons & CROSS) {
        const chosen = cpu.u32(OBJECT + 0x10) + cpu.u32(OBJECT + 0x40) * 16;
        const id = cpu.u16(chosen + 12);
        const at = improve ? cpu.u32(OBJECT + 0x1c) : free();
        const slot = SAVE + 0x548 + at * 12;
        cpu.setU8(slot, 1);
        cpu.setU8(slot + 1, cpu.u16(chosen + 10));
        cpu.setU16(slot + 2, id);
        cpu.setU32(SAVE + 0x696f0, cpu.u32(SAVE + 0x696f0) - 500);
        made.push(id);
        madeIn.push(at);
      }
      cpu.setU8(OBJECT + 0x21, improve && buttons & CIRCLE ? 7 : 6);
    }
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_sfx, () => {
    assert.equal(arg(0), OBJECT - 0x40, "the town");
    sounds.push(arg(1));
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(cpu.u8(PRINTER + 0x12f), cpu.u8(HUD + 0x534) - 9, "text in the layer it's on");
    const format = cpu.string(arg(3));
    const text = format === "%s" ? cpu.string(cpu.reg[8]! >>> 0) : format;
    prints.push(text);
    placed.push({ text, x: arg(1), y: arg(2), colour: cpu.u8(PRINTER + 0x12e) });
    return 0;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    onTreeLayer();
    fills++;
    rects.push({
      x: arg(1),
      y: arg(2),
      w: arg(3),
      h: arg(4),
      rgb: (arg(5) << 16) | (arg(6) << 8) | arg(7),
    });
    return 0;
  });
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  // What new gear's taken as seen (the blob's save data is new, so cleared, at rf_init).
  if (options.newGear) cpu.setU8(SAVE + 0x666e0 + NEW_SEEDED, options.newGear.seeded ?? 0);
  for (const k of options.seen ?? [8, RANGED_BITS + 4]) {
    const at = SAVE + 0x666e0 + NEW_WEAPONS + (k >> 3);
    cpu.setU8(at, cpu.u8(at) | (1 << (k & 7)));
  }
  return {
    cpu,
    /** The weapons the smithy made. */
    made,
    /** The box slots they went to. */
    madeIn,
    /** The menus' fields (the task's state and the viewer's aside). */
    menu: () =>
      Array.from({ length: 0x52 - 8 }, (_, k) => (k + 8 === 0x20 ? 0 : cpu.u8(OBJECT + 8 + k))),
    /** A frame of the smithy: the town's call of its task with `pressed` newly pressed. */
    frame(pressed = 0) {
      buttons = pressed;
      prints.length = 0;
      placed.length = 0;
      sounds.length = 0;
      drawn.length = 0;
      fills = 0;
      rects.length = 0;
      const runs = smithyRuns;
      drew = 0;
      cpu.call(hooks.calls[0]!, [OBJECT]);
      assert.equal(cpu.u8(HUD + 0x534), 10, "the HUD's layer is put back");
      assert.equal(cpu.u8(PRINTER + 0x12f), 3, "the printer's too");
      return {
        prints: [...prints],
        placed: [...placed],
        sounds: [...sounds],
        drawn: [...drawn],
        fills,
        box,
        rects: [...rects],
        ran: smithyRuns > runs,
        /** The smithy's own drawing calls that were made. */
        drew,
      };
    },
  };
}

const NAMED = new Set(MELEE.map((w) => w.name));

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

test("Weaponcraft opens the tree, and ○ goes back to the first menu", () => {
  const s = smithy();
  let f = s.frame();
  assert.ok(f.ran && f.drew === 2, "the smithy's first menu");
  assert.deepEqual(f.prints, []);
  const first = s.menu();

  // The game goes to its second menu and the tree's drawn in that menu's place, from that frame.
  f = s.frame(CROSS);
  assert.ok(f.ran);
  assert.equal(f.drew, 0, "Create and Improve aren't seen");
  assert.ok(f.prints.includes("Iron Sword"), "the tree");
  f = s.frame();
  assert.ok(!f.ran && f.prints.includes("Iron Sword"));

  f = s.frame(CIRCLE);
  assert.deepEqual(f.sounds, [3]);
  assert.ok(
    !f.ran && f.prints.includes("Iron Sword"),
    "still drawn: the menu's from the next frame",
  );
  assert.deepEqual(s.menu(), first);
  f = s.frame();
  assert.ok(f.ran && f.drew === 2);
  assert.deepEqual(f.prints, []);
  assert.ok(s.frame(CROSS).prints.includes("Iron Sword"), "and open it again");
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

  // × on Dark Long, which needs a Steel Sword: refused.
  s.frame(B.down);
  s.frame(B.down);
  s.frame(B.right);
  s.frame(B.down);
  f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7], "refused");
  assert.ok(!f.ran);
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
    f.rects.every((r) => r.y + r.h <= edge),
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
  f = s.frame(SQUARE);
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
  const s = smithy({ locked: (kind, id) => kind === KIND_MELEE && id === 9 });
  s.frame(CROSS);
  s.frame(B.up); // Lone Blade, with none of its material
  let f = s.frame(CROSS);
  assert.deepEqual(f.sounds, [7]);
  assert.ok(!f.prints.includes("Not available yet"), "its pip is red");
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
  // The tree takes ○ again to close.
  s.frame(CIRCLE);
  assert.equal(s.cpu.u8(OBJECT + 0x21), 1);
});

test("□ shows the weapon's info beside the tree: its pages, and what it takes by name", () => {
  const s = smithy();
  s.frame(CROSS);
  s.frame(B.down);
  let f = s.frame(SQUARE); // Buster Sword, improved from Iron Sword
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
    assert.deepEqual(card(), [5, 0], "from the first page");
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
  s.cpu.setU8(OBJECT + 0x24, 1); // Armorcraft
  for (const pressed of [CROSS, 0, CROSS]) {
    const f = s.frame(pressed);
    assert.ok(f.ran && f.drew === 2);
    assert.deepEqual(f.prints, []);
  }
  assert.equal(s.cpu.u8(OBJECT + 0x21), 2, "its own second menu");
});

/** Where each yellow "NEW" was printed. */
const badges = (placed: { text: string; x: number; y: number; colour: number }[]) =>
  placed.filter((p) => p.text === "NEW").map((p) => (assert.equal(p.colour, 18), [p.x, p.y]));
/** The menus' rows' badges, by row. */
const rowBadge = (row: number) => [312 + 140 - 25 - 6 + 1, 32 + row * 36 + 5];
const seenBit = (s: { cpu: Cpu }, at: number, k: number) =>
  (s.cpu.u8(SAVE + 0x666e0 + at + (k >> 3)) >> (k & 7)) & 1;

test("new gear: what's listed on the first visit is taken as seen", () => {
  const s = smithy({ newGear: { armor: [{ kind: 1, id: 1, name: "Helm" }] } });
  let f = s.frame();
  assert.deepEqual(badges(f.placed), []);
  assert.equal(s.cpu.u8(SAVE + 0x666e0 + NEW_SEEDED), 3);
  assert.equal(seenBit(s, NEW_ARMOR, 0), 1);
  f = s.frame(CROSS);
  assert.ok(!f.prints.includes("NEW"));
});

test("new gear: a weapon newly listed has a badge in the first menu and the tree, and SELECT lists only it", () => {
  const hidden = new Set([2]); // Lone Blade's create entry
  const s = smithy({ newGear: {}, unlisted: (table, entry) => table === 1 && hidden.has(entry) });
  s.frame();
  hidden.clear();
  // Into the tree and back: counted again.
  s.frame(CROSS);
  s.frame(CIRCLE);
  let f = s.frame();
  assert.deepEqual(badges(f.placed), [rowBadge(0)]);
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

test("new gear: back from New Armor once its last piece is seen, the cursor's on Leggings", () => {
  const { s } = armorcraft();
  // Only the Helm is new.
  s.cpu.setU8(SAVE + 0x666e0 + NEW_ARMOR, 0b1110);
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

test("new gear without the weapon tree: Armorcraft's marks, none on Weaponcraft", () => {
  const { s, first } = armorcraft(3, { tree: false });
  assert.deepEqual(badges(first.placed), [rowBadge(1)]);
  const f = s.frame();
  assert.deepEqual(badges(f.placed), [rowBadge(0), rowBadge(1), rowBadge(4), rowBadge(5)]);
});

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
    { id: 1, name: "First", type: GS, rarity: 0, into: [3], create: [[100, 1]] },
    { id: 3, name: "Second", type: GS, rarity: 1, into: [4] },
    { id: 4, name: "Third", type: GS, rarity: 2, create: [[100, 1]] },
  ];
  // The Iron Sword in the box is ID 1, so take it out: "Second" is hidden.
  const open = (unlisted?: (table: number, entry: number) => boolean) => {
    const s = smithy({ melee: chain, seen: [], unlisted });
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
  // Nothing above it revealed: at the top.
  const last = open((_, entry) => entry === 0);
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
  // Its entry follows the six weapons' with one.
  const unlisted = smithy({ creates, unlisted: (table, entry) => table === 1 && entry === 5 });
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
