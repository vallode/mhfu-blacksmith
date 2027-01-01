/** The weapon tree's tests' smithy: the blob run with the smithy's task round it, and its weapons. */
import assert from "node:assert/strict";
import { jalTo } from "../src/patches/mips.js";
import {
  BUILDER_CODE,
  CLASS_ROWS,
  DRAW_CODE,
  KIND_MELEE,
  KIND_RANGED,
  MELEE_CREATES,
  POLL_CODE,
  RANGED_CREATES,
  RUN_CODE,
  RUN_END,
  STEP_CODE,
  TASK_CODE,
  VIEW_CODE,
  VIEW_QUEUE_CODE,
  weaponTreeObjects,
} from "../src/patches/weapon-tree.js";
import { ARMOR_ENTRIES, PART_KINDS, newGearObjects } from "../src/patches/new-gear.js";
import type { LoadedOverlay } from "../src/game/load.js";
import { BLOB, SAVE, bootBlob, overlayOf } from "./game.js";
import { saved } from "./save-data.js";

/** Where the Create list's builder has the code the finder reads. */
export const BUILDER = 0x09aa4110;

/** Where the viewer's window has the model drawn. */
export const VIEW_QUEUE = 0x09a85d4c;

/** An overlay with the smithy's code at its EU places and the town's call of its task. */
export function lobby(): { overlay: LoadedOverlay; task: number; call: number } {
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
  put(EXTERNS.rf_tree_view, VIEW_CODE);
  put(VIEW_QUEUE, VIEW_QUEUE_CODE);
  const call = 0x09a7ab84 - 0x20000;
  put(call, [jalTo(task)]);
  const overlay = overlayOf(buf, base);
  return { overlay, task, call };
}

export { BLOB, SAVE };

export const OBJECT = 0x09b10000;

export const PRINTER = 0x08b10000;

export const HUD = 0x08b20000;

export const PAD = 0x08b30000;

export const HUNTER = 0x08b40000;

/** The weapon viewer's model, and what draws it. */
const MODEL = 0x08b60000;
const DRAWER = 0x08b70000;

export const COLOUR_BLIND = 0x08b50000;

export const TABLES = 0x08c00000;

/** A key material no one has found: the armor table's entries past a test's. */
const NEVER_FOUND = 999;

export const NAMES = 0x08d00000;

export const EXTERNS = {
  rf_tree_smithy: 0x09aa1a18,
  rf_tree_trigger: 0x0884fb6c,
  rf_tree_pad: 0x089cc438,
  rf_tree_sfx: 0x09a7ba50,
  rf_tree_hud: 0x089cbbec,
  rf_tree_list: 0x09aa2408,
  rf_tree_viewer: 0x09a85b08,
  rf_tree_view: 0x09a85510,
  rf_tree_queue: 0x0884c9b8,
  rf_tree_drawer: 0x089cbffc,
  rf_tree_choose: 0x09aa3958,
  rf_tree_target: 0x09aa51f0,
  rf_tree_creatable: 0x0885dfa0,
  rf_tree_found: 0x0885c5cc,
  rf_tree_gate: 0x08857a80,
  rf_tree_gate_save: 0x089cc438, // the pad's, as on the disc
  rf_tree_draw: 0x09a80560,
  rf_tree_draw_over: 0x09a80968,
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
export const NEW_GEAR_EXTERNS = {
  rf_new_armor_create: TABLES + 0x60000,
  rf_new_armor_flags: 0x0885dc30,
  rf_new_part_kinds: TABLES + 0x5f000,
};

/** Where new gear's fields are, in Whetstone's save data. */
export const NEW_SEEDED = saved("new_seeded");

export const NEW_WEAPONS = saved("new_weapons");

/** The ranged weapons' bits follow the melee's 1,150 and their 10 shards'. */
export const RANGED_BITS = 1160;
export interface Armor {
  /** Its box kind: 1 Helmet, 2 Plate, 3 Gauntlets, 4 Waist, 0 Leggings. */
  kind: number;
  id: number;
  name: string;
  /** Who wears it, as the game's flags: 1 and 2 the sexes, 4 Blademaster, 8 Gunner. */
  wearers?: number;
}

export const B = { up: 0x10, right: 0x20, down: 0x40, left: 0x80, l: 0x100, r: 0x200 };

export const CROSS = 0x4000;

export const CIRCLE = 0x2000;

/** Classes (the game's WepTypeID). */
export const GS = 0;

export const LBG = 5;

export const LS = 7;

export const BOW = 10;

export interface Weapon {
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
export const MELEE: Weapon[] = [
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
export const RANGED: Weapon[] = [
  { id: 1, name: "Cross Bowgun", type: LBG, rarity: 0, create: [[100, 1]] },
  { id: 3, name: "Hunter's Bow", type: BOW, rarity: 0, into: [4], create: [[101, 1]] },
  { id: 4, name: "Longbow", type: BOW, rarity: 1, improve: [[200, 2]] },
];

/** The blob with the tree, its hook, and the town's call of the smithy's task, in a CPU. */
/** pouch-slots.c's functions, when it's linked, and the live pouch they give. */
const POUCH_EXTERNS = {
  rf_pouch_live: 0x09b64000,
  rf_pouch_size: 0x09b64010,
  rf_pouch_home: 0x09b64020,
};
const POUCH_LIVE = 0x09f60000;
const HALL_HELD = 0x09b64030;

const WISHLIST_EXTERNS = {
  rf_wishlist_has_weapon: 0x08892f00,
  rf_wishlist_toggle_weapon: 0x08892f10,
};
const RATIO_SIDE = 0x08892f20;

export function smithy(
  options: {
    melee?: Weapon[];
    /** Weapons whose create entry is G rank's, which isn't open. */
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
    /**
     * Items the hunter hasn't found: each create entry's first material is a key, so the game
     * doesn't list an entry whose first material isn't found, unless it can be made.
     */
    unfound?: (item: number) => boolean;
    /** G rank's gear open: the gate the smithy's check asks of a G rank entry. */
    gate?: boolean;
    /** More pouch slots (pouch-slots.c) linked, 32 slots: what slots 24 on hold. */
    tail?: [number, number][];
    /** The hall's smithy in the blob: whether its previews wait for another hunter. */
    held?: () => boolean;
    /** The wishlist in the blob, with nothing on it. */
    wishlist?: boolean;
    /** HUD width in the blob: told each side the windows drawn next go to. */
    onSide?: (to: number) => void;
  } = {},
) {
  const MELEE_TABLE = options.melee ?? MELEE;
  const calls = [
    { call: 0x09a7ab84, target: EXTERNS.rf_tree_smithy },
    { call: 0x09aa23c0, target: EXTERNS.rf_tree_draw },
    { call: 0x09aa23cc, target: EXTERNS.rf_tree_draw_over },
  ];
  const g = bootBlob({
    objects: [
      ...(options.newGear?.tree === false ? [] : weaponTreeObjects()),
      ...(options.newGear ? newGearObjects() : []),
    ],
    externs: {
      ...EXTERNS,
      ...(options.colourBlind == null ? {} : { rf_colour_blind: COLOUR_BLIND }),
      ...(options.newGear ? NEW_GEAR_EXTERNS : {}),
      ...(options.tail ? POUCH_EXTERNS : {}),
      ...(options.held ? { rf_hall_smithy_held: HALL_HELD } : {}),
      ...(options.wishlist ? WISHLIST_EXTERNS : {}),
      ...(options.onSide ? { rf_ratio_side: RATIO_SIDE } : {}),
    },
    hooks: { calls },
  });
  const { cpu, arg } = g;
  if (options.wishlist)
    for (const at of Object.values(WISHLIST_EXTERNS)) cpu.native.set(at, () => 0);
  if (options.onSide) cpu.native.set(RATIO_SIDE, () => (options.onSide!(arg(0) | 0), 0));
  if (options.tail) {
    cpu.native.set(POUCH_EXTERNS.rf_pouch_live, () => POUCH_LIVE);
    cpu.native.set(POUCH_EXTERNS.rf_pouch_size, () => 32);
    cpu.native.set(POUCH_EXTERNS.rf_pouch_home, () => 0);
    options.tail.forEach(([item, n], k) => {
      cpu.setU16(POUCH_LIVE + (24 + k) * 4, item);
      cpu.setU16(POUCH_LIVE + (24 + k) * 4 + 2, n);
    });
  }
  const hooks = g.hooks!;
  cpu.native.set(COLOUR_BLIND, () => options.colourBlind!);
  cpu.native.set(HALL_HELD, () => (options.held!() ? 1 : 0));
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
    cpu.setU8(entry + 1, options.locked?.(w.kind, w.id) ? 2 : 0);
    cpu.setU8(entry + 20, 1);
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
  // The smithy's object: running, in Weaponcraft's menu with its cursor on Create Weapon.
  cpu.setU8(OBJECT + 0x20, 2);
  cpu.setU8(OBJECT + 0x21, 2);
  cpu.setU8(OBJECT + 0x23, 1);
  cpu.setU8(OBJECT + 0x24, 0);
  cpu.setU8(OBJECT + 0x25, 0);
  cpu.setU8(OBJECT + 0x27, 2);
  cpu.setU32(OBJECT + 0x4c, 1);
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
    cpu.setU8(entry + 20, 1);
  });
  // The rest of the table: entries the game doesn't list, their key never found.
  for (let k = armor.length; k < ARMOR_ENTRIES; k++) {
    const entry = NEW_GEAR_EXTERNS.rf_new_armor_create + k * 26;
    cpu.setU16(entry + 4, NEVER_FOUND);
    cpu.setU16(entry + 6, 1);
    cpu.setU8(entry + 20, 1);
  }
  // What the smithy's check calls: whether an item's been found, and G rank's gate (shut).
  cpu.native.set(EXTERNS.rf_tree_found, () =>
    arg(1) === NEVER_FOUND || options.unfound?.(arg(1)) ? 0 : 1,
  );
  cpu.native.set(EXTERNS.rf_tree_gate, () => {
    assert.deepEqual([arg(0), arg(1)], [cpu.u32(EXTERNS.rf_tree_gate_save), 14]);
    return options.gate ? 1 : 0;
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
  // The box's first two slots, and (as the game's hooked counts have them) the pouch's past 24.
  const held = (item: number) =>
    (cpu.u16(SAVE + 0x3428) === item
      ? cpu.u16(SAVE + 0x342a)
      : cpu.u16(SAVE + 0x342c) === item
        ? cpu.u16(SAVE + 0x342e)
        : 0) + (options.tail ?? []).reduce((n, [i, a]) => n + (i === item ? a : 0), 0);
  const creatable = (entry: number) => {
    const w = creates.get(entry);
    return !!w && w.create.every(([item, n]) => held(item) >= n) && !options.locked?.(w.kind, w.id);
  };
  /** Whether the game lists it: its first material found, or it can be made. */
  const listed = (item: number) => !options.unfound?.(item);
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
        .filter((a) => a.kind === kind && listed(300))
        .filter((a) => ((a.wearers ?? 15) & who) !== 0 && ((a.wearers ?? 15) & 1) !== 0),
    );
    // Each row's name, as the game's text.
    for (let k = 0; k < cpu.u32(OBJECT + 0x48); k++) {
      cpu.setU32(LIST + k * 16 + 4, armorNames[cpu.u16(LIST + k * 16 + 14)]!);
    }
    cpu.setU16(OBJECT + 0x34, Math.ceil(cpu.u32(OBJECT + 0x48) / 8));
  };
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
  // The weapon viewer: asked for a model (+0x2C 1), it's there three frames after.
  const viewer = { loaded: [] as [number, number][], away: 0, turned: 0, shown: 0 };
  cpu.setU8(OBJECT + 0x2b, 1);
  cpu.setU32(OBJECT + 0x9e0c, MODEL);
  cpu.setU32(EXTERNS.rf_tree_drawer, DRAWER);
  let wait = 0;
  cpu.native.set(EXTERNS.rf_tree_viewer, () => {
    assert.equal(cpu.u8(OBJECT + 0x2c), 0, "not with a model loading");
    viewer.away++;
    cpu.setU8(OBJECT + 0x2b, 1);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_view, () => {
    assert.equal(arg(0), OBJECT);
    assert.equal(cpu.u32(OBJECT + 0x4c) & 0x10, 0, "the viewer's shown for weapons, not skills");
    const at = cpu.u32(OBJECT + 0x10) + cpu.u32(OBJECT + 0x40) * 16;
    const weapon: [number, number] = [cpu.u8(at + 0xa), cpu.u16(at + 0xc)];
    if (cpu.u8(OBJECT + 0x2c) === 1) {
      viewer.loaded.push(weapon);
      cpu.setU8(OBJECT + 0x2c, 2);
      wait = 2;
    } else if (cpu.u8(OBJECT + 0x2c) === 2) {
      assert.deepEqual(weapon, viewer.loaded.at(-1), "the same weapon until it's loaded");
      if (--wait) return 0;
      cpu.setU8(OBJECT + 0x2b, 0);
      cpu.setU8(OBJECT + 0x2c, 0);
    } else if (!cpu.u8(OBJECT + 0x2b)) {
      viewer.turned++;
    }
    return 0;
  });
  cpu.native.set(EXTERNS.rf_tree_queue, () => {
    assert.deepEqual([0, 1, 2, 3].map(arg), [DRAWER, 16, MODEL, 1]);
    viewer.shown++;
    return 1;
  });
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
    } else if (at === 2 && buttons & CIRCLE) {
      cpu.setU8(OBJECT + 0x21, 1);
      cpu.setU8(OBJECT + 0x27, 3);
      cpu.setU32(OBJECT + 0x4c, cpu.u32(OBJECT + 0x4c) & ~1);
    } else if (at === 2 && buttons & CROSS) {
      assert.ok(
        cpu.u8(OBJECT + 0x24) !== 0 || cpu.u8(OBJECT + 0x25) !== 0,
        "Create Weapon's is the tree's",
      );
      cpu.setU8(OBJECT + 0x21, cpu.u8(OBJECT + 0x24) === 0 ? 6 : 3);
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
  g.init();
  // What new gear's taken as seen (the blob's save data is new, so cleared, at rf_init).
  if (options.newGear) cpu.setU8(NEW_SEEDED, options.newGear.seeded ?? 0);
  for (const k of options.seen ?? [8, RANGED_BITS + 4]) {
    const at = NEW_WEAPONS + (k >> 3);
    cpu.setU8(at, cpu.u8(at) | (1 << (k & 7)));
  }
  return {
    cpu,
    /** The weapons the smithy made. */
    made,
    /** The box slots they went to. */
    madeIn,
    /** What the weapon viewer did: the models it loaded, and how often it was put away, turned and drawn. */
    viewer,
    /** The menus' fields (the task's state and the viewer's aside). */
    menu: () =>
      Array.from({ length: 0x52 - 8 }, (_, k) =>
        [0x20, 0x2b, 0x2c].includes(k + 8) ? 0 : cpu.u8(OBJECT + 8 + k),
      ),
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

export const NAMED = new Set(MELEE.map((w) => w.name));

/** Where each yellow "NEW" was printed. */
export const badges = (placed: { text: string; x: number; y: number; colour: number }[]) =>
  placed.filter((p) => p.text === "NEW").map((p) => (assert.equal(p.colour, 18), [p.x, p.y]));
