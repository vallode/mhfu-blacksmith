import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { WEAPON_HISTORY_OBJECTS } from "../src/blob/weapon-history-object.js";
import { favoritesObjects } from "../src/patches/favorites.js";
import {
  CARDS,
  CARD_BYTES,
  CARD_TABLE,
  SAVE_DATA,
  WEAPON_HISTORY,
} from "../src/patches/guild-card-space.js";
import { largeMonsterBits } from "../src/patches/weapon-history.js";
import {
  RARE_DROP,
  WEAPON_ELEMENT,
  boonMaterial,
  boonsFor,
  encodeMaterials,
  encodeWeapons,
} from "../src/patches/weapon-boon.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import { saved } from "./save-data.js";

const FILE = 0x09b02000;
const TALK = 0x09a30000;
const BANK = 0x09a50000;
const NPC = 0x09a60000;
const CHECK = 0x09a99c28;
const MARK = 0x09a9ed58;
const CARD_WINDOW = 0x08830078;
const LIST_SITE = 40;
const BOX = SAVE + 0x548;
const QUEST = 0x09b00000;
const CTRL = 0x09fff000;
const ARGS = 0x09ffe000;
const MENU = 0x09b1a848;
const BUFFER = MENU + 0xa2;
const SWAP = 0x09aea800;
const SORTED = 0x09ae74b0;
const SITE = 8;
const RECORD = 84;
const RATHALOS = 1;
const TIGREX = 70;
const SMALL = 5;
const SHOP = 0x09b10040;
const PRINTER = 0x09a00000;
const KEYBOARD = 0x09a10000;
const OSK = 0x09a10200;
const GAME_NAME = 0x09a10400;
const { up: UP, cross: CROSS, circle: CIRCLE, down: DOWN, triangle: TRIANGLE } = BUTTON;
const ATTACK = 0x088d8ed4;
const GETTER = 0x088da398;
const RAISE = 0x088da740;
const VTABLE = 0x09a00500;
const GAME = 0x09a00600;
const HUNTER = 0x09a20000;
const ITEM_BOX = SAVE + 0x3428;
const ZENNY = SAVE + 0x696f0;
const MELEE = 200;
const RATHALOS_PLATE = 551;
const MACHALITE = 130;
const POUCH = SAVE + 0x43c8;
const SMITHY = {
  rf_tree_smithy: 0x09aa1a18,
  rf_tree_draw: 0x09aa8560,
  rf_tree_draw_over: 0x09aa8968,
  rf_tree_title_bar: 0x08830fac,
  rf_print: 0x088920a8,
  rf_tree_trigger: 0x0884fb6c,
  rf_tree_pad: 0x09a00300,
  rf_tree_sfx: 0x09a7ba50,
  rf_tree_hud: 0x09a00304,
  rf_printer: 0x09a00204,
  rf_box: 0x0882d000,
  rf_fill: 0x0882a000,
  rf_equipment_icon: 0x08831000,
  rf_tree_frame: 0x08831100,
  rf_tree_zenny: 0x08831200,
  rf_tree_pages: 0x08831300,
  rf_tree_rarity_colour: 0x08831400,
  rf_tree_material: 0x08831500,
  rf_keyboard: 0x08868c04,
  rf_keyboard_object: 0x09a00308,
  rf_keyboard_busy: 0x74,
  rf_card_piece: 0x08820fb4,
  rf_card_name: 0x0885c968,
  rf_card_name_object: 0x09a0030c,
};

/** pouch-slots.c's, as native stubs: W at `LIVE` with `slots` slots, and its window's home. */
const LIVE_FN = 0x09b60000;
const SIZE_FN = 0x09b60010;
const HOME_FN = 0x09b60020;
const LIVE = 0x09b61000;

function game(options: { favorites?: boolean; card?: boolean; pouch?: number } = {}) {
  const [large0, large1, large2] = largeMonsterBits([
    { largeMonsters: [{ monsterId: RATHALOS }, { monsterId: TIGREX }] },
    {
      largeMonsters: Array.from({ length: 30 }, (_, k) => ({ monsterId: 20 + k })),
    },
  ]);
  const favorites: Record<string, number> = options.favorites
    ? {
        rf_grid: 0x09aec6a0,
        rf_grid_layouts: 0x09b0f000,
        rf_grid_hud: 0x09a00200,
        rf_fill: 0x0882a000,
        rf_window: 0x0882b000,
        rf_favorites_bar: 0x08838b08,
        rf_favorites_sound: 0x08839000,
        rf_favorites_sound_object: 0x09a00208,
        rf_favorites_change_run: 0x09ad0000,
        rf_favorites_sell_run: 0x09ad1000,
        rf_favorites_pages: 0x08850e58,
        // Swap is the fourth of its calls, Sort the fifth.
        rf_favorites_site: SITE,
      }
    : { rf_history_site: SITE + 4 };
  const g = bootBlob({
    objects: [
      ...(options.favorites ? favoritesObjects() : []),
      ...decodeObjects(WEAPON_HISTORY_OBJECTS),
    ],
    externs: {
      ...favorites,
      rf_history_swap: SWAP,
      rf_history_sorted: SORTED,
      rf_history_large0: large0,
      rf_history_large1: large1,
      rf_history_large2: large2,
      ...SMITHY,
      rf_talk: 0x09a00700,
      rf_smith_check: CHECK,
      rf_smith_mark: MARK,
      rf_card_window: CARD_WINDOW,
      rf_card_list_site: LIST_SITE,
      rf_boon_attack: ATTACK,
      rf_boon_getter: GETTER,
      rf_boon_raise: RAISE,
      rf_boon_game: 0x09a00400,
      rf_boon_melee: MELEE,
      ...(options.pouch
        ? { rf_pouch_live: LIVE_FN, rf_pouch_size: SIZE_FN, rf_pouch_home: HOME_FN }
        : {}),
    },
    data: {
      rf_boon_vtables: Buffer.from(new Uint32Array([VTABLE, 0]).buffer),
      // Weapon 7: three boons and an element. 8: one boon, none. A bow 7: one.
      rf_boon_weapons: encodeWeapons(
        [
          { family: "Blademaster", index: 7, rarity: 8, element: {} as never },
          { family: "Blademaster", index: 8, rarity: 0, element: null },
          { family: "Blademaster", index: MELEE - 1, rarity: 0, element: null },
          { family: "Gunner", index: 7, rarity: 0, element: null },
        ],
        new Set(),
      ).table,
      // Weapon 7 takes a rare drop, 8 an ore.
      rf_boon_materials: encodeMaterials(
        MELEE,
        MELEE + 8,
        {
          Blademaster: Array.from({ length: MELEE }, (_, id) =>
            id === 7
              ? [{ itemId: RATHALOS_PLATE, quantity: 1 }]
              : id === 8
                ? [{ itemId: MACHALITE, quantity: 4 }]
                : [],
          ),
          Gunner: [],
        },
        () => 3,
      ),
    },
  });
  const { cpu } = g;
  cpu.native.set(LIVE_FN, () => LIVE);
  cpu.native.set(SIZE_FN, () => options.pouch ?? 24);
  cpu.native.set(HOME_FN, () => 0);
  /** The game's sort, by ID here: the used slots, with their used byte, into the buffer. */
  cpu.native.set(SORTED, () => {
    const used: Buffer[] = [];
    for (let k = 0; k < 1000; k++) {
      if (cpu.u8(BOX + k * 12)) used.push(cpu.bytes(BOX + k * 12, 12));
    }
    used.sort((a, b) => a.readUInt16LE(2) - b.readUInt16LE(2));
    cpu.fill(BUFFER, 12 * 1000, 0);
    used.forEach((b, k) => cpu.write(BUFFER + k * 12, b));
    return BUFFER;
  });
  if (options.card) {
    cpu.fill(SAVE + WEAPON_HISTORY, CARD_BYTES, 0xab);
    cpu.setU32(SAVE + CARD_TABLE + 94 * 4, 0x1234);
  }
  const load = () => g.init();
  load();

  const hook = (n: number, arg: number) => g.hook(n, arg);
  const slot = (k: number, id: number, type = 5) => {
    cpu.setU8(BOX + k * 12, id ? 1 : 0);
    cpu.setU8(BOX + k * 12 + 1, type);
    cpu.setU16(BOX + k * 12 + 2, id);
  };
  const equip = (k: number) => cpu.setU16(SAVE + 0x44c0, k);
  /** A quest cleared: `rank` the file's (1 Low, 2 High, 5 G), `id` the quest's. */
  const clear = (
    slain: Record<number, number>,
    captured: Record<number, number> = {},
    { rank = 5, id = 100 } = {},
  ) => {
    cpu.setU32(QUEST + 0x50, FILE);
    cpu.setU8(FILE + 0x44, rank);
    cpu.setU16(FILE + 0x64, id);
    cpu.fill(QUEST + 0x29c, 0x168, 0);
    for (const [em, n] of Object.entries(slain)) cpu.setU16(QUEST + 0x29c + Number(em) * 2, n);
    for (const [em, n] of Object.entries(captured)) cpu.setU16(QUEST + 0x350 + Number(em) * 2, n);
    hook(4, QUEST);
  };
  /** The records in use, by box slot. */
  const records = () =>
    new Map(
      Array.from({ length: 50 }, (_, i) => SAVE + WEAPON_HISTORY + 8 + i * RECORD)
        .filter((at) => cpu.u16(at))
        .map((at) => [
          cpu.u16(at) - 1,
          {
            notches: cpu.u8(at + 3),
            hunts: cpu.u16(at + 4),
            captured: cpu.u16(at + 6),
            monsters: Object.fromEntries(
              Array.from({ length: 24 }, (_, k) => [
                cpu.u8(at + 36 + k),
                cpu.u8(at + 60 + k),
              ]).filter(([, n]) => n),
            ),
          },
        ]),
    );
  const call = (target: number, site: number, args: number[]) => {
    for (let k = 0; k < 10; k++) cpu.setU32(ARGS + k * 4, args[k] ?? 0);
    cpu.setU32(ARGS + 24, site);
    cpu.setU32(ARGS + 28, target);
    hook(8, ARGS);
    return cpu.u32(ARGS + 36);
  };
  const frames = (n: number) => {
    for (let k = 0; k < n; k++) hook(2, CTRL);
  };
  const str = (at: number) => cpu.string(at);
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  /** The smithy: its object, what's pressed, what its windows say and what the game ran. */
  const smithy = {
    pressed: 0,
    windows: [] as string[],
    typed: "",
    chars: 0,
    drew: [] as number[],
  };
  cpu.native.set(SMITHY.rf_tree_trigger, () => smithy.pressed);
  cpu.native.set(SMITHY.rf_tree_sfx, () => 0);
  for (const draw of [
    SMITHY.rf_box,
    SMITHY.rf_fill,
    SMITHY.rf_equipment_icon,
    SMITHY.rf_tree_frame,
    SMITHY.rf_tree_zenny,
    SMITHY.rf_tree_pages,
    SMITHY.rf_tree_rarity_colour,
  ]) {
    cpu.native.set(draw, () => 0);
  }
  cpu.native.set(SMITHY.rf_tree_material, () => {
    smithy.windows.push(`material ${reg(7)} x${reg(8)}`);
    return 0;
  });
  for (const at of [SMITHY.rf_tree_draw, SMITHY.rf_tree_draw_over]) {
    cpu.native.set(at, () => {
      smithy.drew.push(reg(5));
      return 0;
    });
  }
  cpu.native.set(SMITHY.rf_card_name, () => GAME_NAME);
  cpu.write(GAME_NAME, Buffer.from("Iron Sword\0"));
  cpu.native.set(SMITHY.rf_keyboard, () => {
    // The keyboard writes what was typed and its result, and is up until the next frame.
    cpu.setU8(KEYBOARD + SMITHY.rf_keyboard_busy, 1);
    const out = reg(8);
    smithy.chars = reg(9);
    [...smithy.typed, "\0"].forEach((c, k) => cpu.setU16(out + k * 2, c.charCodeAt(0)));
    cpu.setU32(KEYBOARD + 0x34, OSK);
    cpu.setU32(OSK + 0x2c, 2);
    return 0;
  });
  cpu.setU32(SMITHY.rf_tree_hud, HUD);
  cpu.setU32(SMITHY.rf_printer, PRINTER);
  cpu.setU32(SMITHY.rf_tree_pad, 1);
  cpu.setU32(SMITHY.rf_keyboard_object, KEYBOARD);
  cpu.setU8(SHOP + 0x20, 2);
  cpu.setU8(SHOP + 0x21, 1);
  cpu.native.set(SMITHY.rf_tree_title_bar, () => 0);
  const rows: string[] = [];
  cpu.native.set(SMITHY.rf_print, () => {
    rows.push(str(reg(8)));
    smithy.windows.push(str(reg(8)));
    return 0;
  });
  /** Improve Weapon's box, slid in, its cursor on `slot`. */
  const box = (slot: number) => {
    cpu.setU8(SHOP + 0x20, 2);
    cpu.setU8(SHOP + 0x21, 6);
    cpu.setU8(SHOP + 0x23, 1);
    cpu.setU8(SHOP + 0x24, 0);
    cpu.setU8(SHOP + 0x25, 1);
    cpu.setU32(SHOP + 0x4c, 1 | 4 | 16);
    cpu.setU32(SHOP + 0x18, 6);
    cpu.setU32(SHOP + 0x40, slot);
  };
  /** One frame of the smithy's task; what its windows said, and the smithy's own draws. */
  const shop = (pressed = 0) => {
    cpu.setU8(KEYBOARD + SMITHY.rf_keyboard_busy, 0);
    smithy.pressed = pressed;
    smithy.windows = [];
    smithy.drew = [];
    call(SMITHY.rf_tree_smithy, 0, [SHOP]);
    return {
      text: smithy.windows.join("\n"),
      took: cpu.u32(ARGS + 32) === 1,
      drew: [...smithy.drew],
    };
  };
  /** The card's two calls for `piece`: the name it gets, or null for the game's. */
  const card = (piece: number) => {
    call(SMITHY.rf_card_piece, 0, [HUD, piece, 0]);
    const result = call(SMITHY.rf_card_name, 0, [0, 5, 7]);
    return cpu.u32(ARGS + 32) ? str(result) : null;
  };
  cpu.setU32(0x09a00400, GAME);
  // The smith's greeting, in the talk's bank.
  cpu.setU32(0x09a00700, TALK);
  cpu.setU32(TALK + 0x12d8c, BANK);
  cpu.setU32(TALK + 0x2c, BANK + 0x18);
  cpu.setU8(TALK + 0x3e, 144);
  const marked: number[] = [];
  cpu.native.set(CHECK, () => 0);
  cpu.native.set(MARK, () => {
    marked.push(reg(5));
    return 0;
  });
  /** A frame of the smithy's greeting, or of its menu after: the talk's pages, as text. */
  const greet = (task: number) => {
    cpu.setU8(SHOP + 0x20, task);
    cpu.setU8(SHOP + 0x21, task === 2 ? 1 : 0);
    call(SMITHY.rf_tree_smithy, 0, [SHOP]);
    const message = cpu.u32(TALK + 0x2c);
    if (message === BANK + 0x18) return null;
    const entries = (cpu.u32(TALK + 0x12d8c) + cpu.u32(message + 4)) >>> 0;
    return Array.from({ length: cpu.u8(TALK + 0x3e) }, (_, k) => ({
      kind: cpu.u32(entries + k * 8),
      text: str((entries + cpu.u32(entries + k * 8 + 4)) >>> 0),
    }));
  };
  const bubble = (flag: number) => {
    marked.length = 0;
    call(CHECK, 0, [SHOP, NPC, flag]);
    return marked.length > 0;
  };
  const give = (k: number, id: number, count: number) => {
    cpu.setU16(ITEM_BOX + k * 4, id);
    cpu.setU16(ITEM_BOX + k * 4 + 2, count);
  };
  cpu.native.set(ATTACK, () => {
    cpu.setU16(HUNTER + 0x420, 250);
    return 0;
  });
  cpu.native.set(GETTER, () => (reg(5) === 8 ? 10 : 30));
  cpu.native.set(RAISE, () => reg(6));
  /** The hunter with box slot `k`'s weapon: their attack, affinity and element 22. */
  const stats = (k: number) => {
    cpu.setU8(HUNTER + 0x4e9, cpu.u8(BOX + k * 12 + 1));
    cpu.setU16(HUNTER + 0x4ea, cpu.u16(BOX + k * 12 + 2));
    cpu.call(cpu.u32(VTABLE), [HUNTER]);
    const took = (target: number, args: number[], own: number) => {
      const result = call(target, 0, args);
      return cpu.u32(ARGS + 32) ? result | 0 : own;
    };
    return {
      attack: cpu.u16(HUNTER + 0x420),
      affinity: took(GETTER, [HUNTER, 8], 10),
      element: took(RAISE, [HUNTER, 16, 22], 22),
    };
  };
  return {
    symbol: g.symbol,
    greet,
    bubble,
    give,
    stats,
    cpu,
    load,
    slot,
    equip,
    clear,
    records,
    call,
    frames,
    smithy,
    shop,
    card,
    box,
    rows,
  };
}

test("the history's slot is the one before Whetstone's save data, outside the kept cards", () => {
  assert.equal(WEAPON_HISTORY, SAVE_DATA - CARD_BYTES);
  assert.equal(WEAPON_HISTORY, CARDS + 94 * CARD_BYTES);
});

test("large monsters are bits by emID, those out of range left out", () => {
  const bits = largeMonsterBits([
    { largeMonsters: [1, 31, 32, 70, 0, 90].map((monsterId) => ({ monsterId })) },
  ]);
  assert.deepEqual(bits, [0x80000002, 1, 1 << 6]);
});

test("a card left in the slot is cleared once, and the history then kept", () => {
  const g = game({ card: true });
  assert.equal(g.cpu.u32(SAVE + WEAPON_HISTORY), 0, "an empty card to the game");
  assert.equal(g.cpu.u32(SAVE + CARD_TABLE + 94 * 4), 0);
  assert.equal(g.records().size, 0);
  g.slot(3, 7);
  g.equip(3);
  g.clear({ [RATHALOS]: 1 });
  g.load();
  assert.equal(g.records().get(3)?.hunts, 1);
});

test("a clear with a large monster is a notch, with what was hunted", () => {
  const g = game();
  g.slot(3, 7);
  g.equip(3);
  g.clear({ [RATHALOS]: 1, [SMALL]: 9 }, { [TIGREX]: 1 });
  g.clear({ [RATHALOS]: 2 });
  assert.deepEqual(g.records().get(3), {
    notches: 2,
    hunts: 2,
    captured: 1,
    monsters: { [RATHALOS]: 3, [TIGREX]: 1 },
  });
});

test("no notch for small monsters only, no weapon, or armor in the weapon's slot", () => {
  const g = game();
  g.slot(3, 7);
  g.equip(3);
  g.clear({ [SMALL]: 9 });
  g.equip(0xffff);
  g.clear({ [RATHALOS]: 1 });
  g.equip(4);
  g.clear({ [RATHALOS]: 1 });
  g.slot(4, 7, 2);
  g.clear({ [RATHALOS]: 1 });
  assert.equal(g.records().size, 0);
});

test("counts stop at 255, and the least hunted makes room for a 25th monster", () => {
  const g = game();
  g.slot(0, 7);
  g.equip(0);
  g.clear({ [RATHALOS]: 300 });
  for (let em = 20; em < 43; em++) g.clear({ [em]: 2 });
  g.clear({ [TIGREX]: 1 });
  const { monsters } = g.records().get(0)!;
  assert.equal(monsters[RATHALOS], 255);
  assert.equal(monsters[TIGREX], 1);
  assert.equal(Object.keys(monsters).length, 24);
  assert.equal(monsters[20], undefined);
});

test("with 50 weapons, a new one takes the place of the fewest notches under 10", () => {
  const g = game();
  for (let k = 0; k < 52; k++) g.slot(k, 7);
  for (let k = 0; k < 50; k++) {
    g.equip(k);
    for (let n = 0; n < (k === 20 ? 1 : 2); n++) g.clear({ [RATHALOS]: 1 });
  }
  g.equip(50);
  g.clear({ [RATHALOS]: 1 });
  assert.equal(g.records().has(20), false);
  assert.equal(g.records().get(50)?.hunts, 1);
  for (const k of [...g.records().keys()]) {
    g.equip(k);
    for (let n = 0; n < 10; n++) g.clear({ [RATHALOS]: 1 });
  }
  g.equip(51);
  g.clear({ [RATHALOS]: 1 });
  assert.equal(g.records().has(51), false, "no record with 10 notches is dropped");
});

test("an improved weapon keeps its history; an emptied slot or armor there loses it", () => {
  const g = game();
  for (const k of [0, 1]) {
    g.slot(k, 7);
    g.equip(k);
    g.clear({ [RATHALOS]: 1 });
  }
  g.slot(0, 8);
  g.slot(1, 0);
  g.frames(7);
  assert.equal(g.records().size, 2, "not before the slot has stayed empty");
  g.frames(1);
  assert.deepEqual([...g.records().keys()], [0]);
  g.slot(0, 8, 2);
  g.frames(8);
  assert.equal(g.records().size, 0);
});

test("Arrange's swap takes the histories along", () => {
  const g = game();
  for (const [k, id] of [
    [0, 7],
    [905, 8],
  ] as const) {
    g.slot(k, id);
    g.equip(k);
    for (let n = 0; n <= (k ? 1 : 0); n++) g.clear({ [RATHALOS]: 1 });
  }
  g.call(SWAP, SITE + 5, [MENU, 0, 905]);
  assert.equal(g.records().get(0)?.hunts, 2);
  assert.equal(g.records().get(905)?.hunts, 1);
  g.call(SWAP, SITE + 5, [MENU, 905, 500]);
  assert.deepEqual(
    [...g.records().keys()].sort((a, b) => a - b),
    [0, 500],
  );
});

for (const favorites of [false, true]) {
  test(`Sort takes the histories along${favorites ? ", with favorites first" : ""}`, () => {
    const g = game({ favorites });
    [50, 30, 0, 40, 10].forEach((id, k) => g.slot(k, id));
    for (const k of [0, 1]) {
      g.equip(k);
      for (let n = 0; n <= k; n++) g.clear({ [RATHALOS]: 1 });
    }
    // The 50 a favorite, which Sort then puts first.
    if (favorites) g.cpu.setU8(saved("favorites"), 1);
    const used = (at: number) => Array.from({ length: 5 }, (_, k) => g.cpu.u8(at + k * 12));
    const slots = () => Object.fromEntries([...g.records()].map(([k, r]) => [k, r.hunts]));

    assert.equal(g.call(SORTED, SITE + 5, [MENU, 1]), BUFFER);
    assert.deepEqual(slots(), { 0: 1, 1: 2 }, "the preview moves nothing");
    assert.deepEqual(used(BUFFER), [1, 1, 1, 1, 0]);
    assert.deepEqual(used(BOX), [1, 1, 0, 1, 1]);

    g.call(SORTED, SITE + 4, [MENU, 1]);
    assert.deepEqual(used(BUFFER), [1, 1, 1, 1, 0]);
    // By ID: 10 30 40 50, and with the favorite first: 50 10 30 40.
    assert.deepEqual(slots(), favorites ? { 0: 1, 2: 2 } : { 3: 1, 1: 2 });
  });
}

test("△ in Improve's box tempers a weapon with ten notches; × is the game's", () => {
  const g = game();
  g.slot(0, 8);
  g.slot(1, 7);
  g.equip(0);
  for (let n = 0; n < 9; n++) g.clear({ [RATHALOS]: 1 }, { [TIGREX]: 1 });
  g.box(0);
  let f = g.shop();
  assert.equal(f.took, false, "the box is the game's");
  assert.equal(
    g.call(SMITHY.rf_tree_draw_over, 0, [SHOP]) && g.rows.length,
    0,
    "no hint below ten",
  );
  assert.equal(g.shop(TRIANGLE).took, false, "under ten: the game's △");
  assert.equal(g.cpu.u32(ARGS + 32), 0);
  g.clear({ [RATHALOS]: 1 });
  assert.equal(g.shop(CROSS).took, false, "× improves, as the game's");
  // The hint, over the smithy's drawing.
  g.rows.length = 0;
  g.call(SMITHY.rf_tree_draw_over, 0, [SHOP]);
  assert.equal(g.cpu.u32(ARGS + 32), 0, "the game's draw still runs");
  assert.deepEqual(
    g.rows,
    ["~B02", "Temper"],
    "the icon at 16 and the word at 14, as the game's own",
  );
  g.box(1);
  g.rows.length = 0;
  g.call(SMITHY.rf_tree_draw_over, 0, [SHOP]);
  assert.deepEqual(g.rows, [], "not on another weapon");
  assert.equal(g.shop(TRIANGLE).took, false, "another weapon, with no record");

  g.box(0);
  f = g.shop(TRIANGLE);
  assert.equal(f.took, true);
  assert.match(f.text, /Execute which tempering\?[\s\S]*Name\n/);
  assert.deepEqual(f.drew, [], "nothing of the smithy behind");
  assert.ok(g.shop().took);
  // ○ is back to the box, the frame drawn by the blob as the game's task isn't run.
  f = g.shop(CIRCLE);
  assert.ok(f.took);
  assert.equal(f.text, "");
  assert.deepEqual(f.drew, [1, 2]);
  assert.equal(g.shop().took, false);
  assert.equal(g.cpu.u8(SHOP + 0x21), 6);
});

test("for the box's filter: whether a slot's weapon can be tempered, and whether the windows are open", () => {
  const g = game();
  g.slot(0, 8);
  g.slot(1, 7);
  g.equip(0);
  for (let n = 0; n < 10; n++) g.clear({ [RATHALOS]: 1 });
  const temperable = (slot: number) => g.cpu.call(g.symbol("rf_weapon_temperable"), [slot]);
  const open = () => g.cpu.call(g.symbol("rf_weapon_rite_open"), []);
  assert.deepEqual([0, 1, 2, 1000].map(temperable), [1, 0, 0, 0]);
  g.box(0);
  assert.equal(open(), 0);
  g.shop(TRIANGLE);
  assert.equal(open(), 1);
  g.shop(CIRCLE);
  assert.equal(open(), 0);
});

test("only Improve's box, slid in, tempers", () => {
  const g = game();
  g.slot(0, 8);
  g.equip(0);
  for (let n = 0; n < 10; n++) g.clear({ [RATHALOS]: 1 });
  for (const [offset, value] of [
    [0x20, 1],
    [0x21, 2],
    [0x23, 3],
    [0x24, 1],
    [0x25, 0],
    [0x4c, 1],
    [0x18, 3],
  ] as const) {
    g.box(0);
    g.cpu.setU8(SHOP + offset, value);
    assert.equal(g.shop(TRIANGLE).took, false, `+0x${offset.toString(16)} ${value}`);
  }
  g.box(0);
  assert.equal(g.shop(UP).took, false);
  assert.equal(g.shop(CROSS).took, false);
  assert.equal(g.shop(TRIANGLE).took, true);
});

test("at ten notches the smith speaks once, and the weapon can be named", () => {
  const g = game();
  g.slot(3, 7);
  g.equip(3);
  for (let n = 0; n < 9; n++) g.clear({ [RATHALOS]: 1 });
  assert.equal(g.bubble(1), false);
  assert.equal(g.greet(1), null, "the game's own greeting below ten");
  g.clear({ [RATHALOS]: 1 });
  assert.equal(g.bubble(0), false, "talking isn't asking for a bubble");
  assert.equal(g.bubble(1), true);
  const pages = g.greet(1)!;
  assert.deepEqual(
    pages.map((p) => p.kind),
    [2, 2, 2, 2, 0],
  );
  assert.match(pages[1]!.text, /deserves\na name/);
  for (const page of pages) {
    for (const line of page.text.split("\n")) assert.ok(line.length <= 22, line);
  }
  assert.equal(g.greet(1)!.length, 5, "while it's being read");
  assert.equal(g.greet(2), null, "the greeting's message is back");
  assert.equal(g.cpu.u8(TALK + 0x3e), 144);
  assert.equal(g.bubble(1), false);
  assert.equal(g.greet(1), null, "told once");
  g.greet(2);
  g.box(3);
  g.smithy.typed = "  Mercy~% ";
  assert.match(g.shop(TRIANGLE).text, /Execute which tempering\?[\s\S]*Iron Sword[\s\S]*/);
  g.shop(CROSS);
  const named = g.shop().text;
  assert.match(named, /Mercy/);
  assert.doesNotMatch(named, /Mercy~%/);
  g.shop(CIRCLE);
  assert.equal(g.shop().took, false);
  assert.equal(g.card(BOX + 3 * 12), "Mercy");
  // Not another slot's card, a piece outside the box (the tree's) or between slots.
  g.slot(4, 7);
  assert.equal(g.card(BOX + 4 * 12), null);
  assert.equal(g.card(SHOP), null);
  assert.equal(g.card(BOX + 3 * 12 + 2), null);

  g.smithy.typed = "";
  g.box(3);
  g.shop(TRIANGLE);
  g.shop(CROSS);
  g.shop();
  assert.equal(g.card(BOX + 3 * 12), null, "an empty name takes it off");
});

test("a name holds 20 characters, fewer when many are accented, and stays in its record", () => {
  const g = game();
  g.slot(3, 7);
  g.equip(3);
  for (let n = 0; n < 10; n++) g.clear({ [RATHALOS]: 1 });
  g.box(3);
  g.shop(TRIANGLE);
  const name = (typed: string) => {
    g.smithy.typed = typed;
    g.shop(CROSS);
    g.shop();
    return Buffer.from(g.card(BOX + 3 * 12)!, "latin1").toString();
  };
  assert.equal(name('Wyvern Blade "Maple"'), 'Wyvern Blade "Maple"');
  assert.equal(g.smithy.chars, 21, "with its 0");
  assert.equal(name("Épée du Seigneur été"), "Épée du Seigneur été");
  assert.equal(name("é".repeat(20)), "é".repeat(12), "cut at a whole character");
  assert.match(g.shop().text, /Attack Up\n5000z/, "its boons are untouched");
});

test("boons by rank, and a byte per weapon with whether it has an element", () => {
  assert.deepEqual([0, 2, 3, 6, 7, 9].map(boonsFor), [1, 1, 2, 2, 3, 3]);
  const { table, melee } = encodeWeapons(
    [
      { family: "Blademaster", index: 2, rarity: 3, element: null },
      { family: "Blademaster", index: 3, rarity: 3, element: null },
      { family: "Gunner", index: 2, rarity: 9, element: {} as never },
    ],
    new Set([2]),
  );
  assert.equal(melee, 4);
  assert.deepEqual(
    [...table],
    [0, 0, 2 | WEAPON_ELEMENT | (3 << 3), 2 | (3 << 3), 0, 0, 3 | WEAPON_ELEMENT | (9 << 3)],
  );
});

/** A game at the chosen weapon's rows, with `hunts` on box slot 0's weapon `id`. */
function offering(id: number, hunts: number, pouch?: number) {
  const g = game({ pouch });
  g.slot(0, id);
  g.equip(0);
  for (let n = 0; n < hunts; n++) g.clear({ [RATHALOS]: 1 });
  g.shop();
  g.shop(CROSS);
  g.give(5, RATHALOS_PLATE, 6);
  g.give(6, MACHALITE, 2);
  g.cpu.setU32(ZENNY, 100000);
  g.box(0);
  return { ...g, text: g.shop(TRIANGLE).text };
}

/** Takes the row `downs` below Name, then answers yes. */
function temper(g: ReturnType<typeof offering>, downs: number) {
  for (let k = 0; k < downs; k++) g.shop(DOWN);
  g.shop(CROSS);
  g.shop(UP);
  g.shop(CROSS);
}

test("a weapon's material is its rare drop, else its rarest, else the one asked least of", () => {
  const rarity = (id: number) => (id < 200 ? 3 : 1);
  const of = (...pairs: [number, number][]) =>
    boonMaterial(
      pairs.map(([itemId, quantity]) => ({ itemId, quantity })),
      rarity,
    );
  assert.equal(of([MACHALITE, 1], [RATHALOS_PLATE, 4]), RATHALOS_PLATE | RARE_DROP);
  assert.equal(of([300, 1], [MACHALITE, 4]), MACHALITE);
  assert.equal(of([MACHALITE, 4], [131, 2], [132, 0]), 131);
  assert.equal(of([MACHALITE, 2], [131, 2]), 131);
  assert.equal(of([904, 1], [300, 9]), 300);
  assert.equal(of([904, 1]), 904);
  assert.equal(of([0, 0]), 0);
});

test("a tempering takes the material and zenny, and the boon is on the stats", () => {
  const g = offering(7, 60);
  assert.match(g.text, /Name\n[\s\S]*Attack Up\n5000z\nAffinity Up\n5000z\nElement Up/);
  assert.deepEqual(g.stats(0), { attack: 250, affinity: 10, element: 22 });
  assert.match(g.shop(DOWN).text, new RegExp(`Attack \\+4%[\\s\\S]*material ${RATHALOS_PLATE} x1`));
  assert.match(g.shop(CROSS).text, /can't be undone/);
  g.shop(CROSS);
  assert.equal(g.cpu.u32(ZENNY), 100000, "on No: pressed twice, nothing is spent");
  g.shop(CROSS);
  g.shop(UP);
  g.shop(CROSS);
  assert.equal(g.cpu.u32(ZENNY), 95000);
  assert.equal(g.cpu.u16(ITEM_BOX + 5 * 4 + 2), 5);
  assert.deepEqual(g.stats(0), { attack: 260, affinity: 10, element: 22 });
  // The rare drop: 2 for the second, 3 for the third, whose last empties the slot.
  temper(g, 2);
  assert.equal(g.cpu.u16(ITEM_BOX + 5 * 4 + 2), 3);
  temper(g, 3);
  assert.equal(g.cpu.u32(ZENNY), 50000);
  assert.equal(g.cpu.u16(ITEM_BOX + 5 * 4), 0);
  assert.deepEqual(g.stats(0), { attack: 260, affinity: 25, element: 25 });
  assert.match(g.shop(DOWN).text, /holds all the boons/);
  assert.match(g.shop(UP).text, /Atk Aff Elem/);
  assert.equal(g.shop(CIRCLE).text, "", "back to the box");
});

test("an ore is asked in larger amounts, from the Item Box and then the pouch", () => {
  // Weapon 8: one boon, no element, 3 Machalite: 2 are in the box.
  const g = offering(8, 60);
  assert.doesNotMatch(g.text, /Element Up/);
  assert.match(g.shop(DOWN).text, new RegExp(`material ${MACHALITE} x3`));
  g.shop(CROSS);
  assert.doesNotMatch(g.shop().text, /can't be undone/, "refused while short");
  g.cpu.setU16(POUCH, MACHALITE);
  g.cpu.setU16(POUCH + 2, 5);
  g.shop(CROSS);
  g.shop(UP);
  g.shop(CROSS);
  assert.equal(g.cpu.u16(ITEM_BOX + 6 * 4), 0);
  assert.equal(g.cpu.u16(POUCH + 2), 4);
  assert.match(g.shop(DOWN).text, /holds all the boons/);
});

test("with more pouch slots, the material counts and is taken past the save's 24 too", () => {
  // 40 slots: 1 Machalite in the save's pouch, 1 in slot 30, 2 in the box; 3 asked.
  const g = offering(8, 60, 40);
  g.cpu.setU16(POUCH, MACHALITE);
  g.cpu.setU16(POUCH + 2, 1);
  g.cpu.setU16(LIVE + 30 * 4, MACHALITE);
  g.cpu.setU16(LIVE + 30 * 4 + 2, 1);
  g.shop(DOWN);
  g.shop(CROSS);
  assert.match(g.shop().text, /can't be undone/, "4 held: enough");
  g.shop(UP);
  g.shop(CROSS);
  assert.equal(g.cpu.u16(ITEM_BOX + 6 * 4), 0, "the box's first");
  assert.equal(g.cpu.u16(POUCH), 0, "then the save's pouch");
  assert.deepEqual(
    [g.cpu.u16(LIVE + 30 * 4), g.cpu.u16(LIVE + 30 * 4 + 2)],
    [MACHALITE, 1],
    "slot 30's is left",
  );
  assert.ok(
    g.cpu.calls.some((c) => c.address === HOME_FN),
    "the window at 0 first",
  );
  // Short by the save's 24 alone, enough with slot 30's.
  const h = offering(8, 60, 40);
  h.cpu.setU16(LIVE + 30 * 4, MACHALITE);
  h.cpu.setU16(LIVE + 30 * 4 + 2, 1);
  h.shop(DOWN);
  h.shop(CROSS);
  assert.match(h.shop().text, /can't be undone/);
  h.shop(UP);
  h.shop(CROSS);
  assert.equal(h.cpu.u16(LIVE + 30 * 4), 0, "slot 30 emptied");
  // 24 slots, or no pouch code: slot 30 isn't the pouch.
  for (const pouch of [24, undefined]) {
    const k = offering(8, 60, pouch);
    k.cpu.setU16(LIVE + 30 * 4, MACHALITE);
    k.cpu.setU16(LIVE + 30 * 4 + 2, 1);
    k.shop(DOWN);
    k.shop(CROSS);
    assert.doesNotMatch(
      k.shop().text,
      /can't be undone/,
      `short with ${pouch ?? "no"} pouch slots`,
    );
  }
});

test("no boon without the zenny or before its hunts", () => {
  const poor = offering(7, 10);
  poor.cpu.setU32(ZENNY, 4999);
  assert.match(poor.shop(DOWN).text, /Not enough zenny/);
  poor.shop(CROSS);
  poor.shop(CROSS);
  assert.equal(poor.cpu.u16(ITEM_BOX + 5 * 4 + 2), 6);
  poor.cpu.setU32(ZENNY, 5000);
  poor.shop(CROSS);
  poor.shop(UP);
  poor.shop(CROSS);
  assert.equal(poor.cpu.u16(ITEM_BOX + 5 * 4 + 2), 5);
  assert.match(poor.shop(DOWN).text, /needs more hunts/);
});

test("affinity stops at 100", () => {
  const g = offering(7, 10);
  temper(g, 2);
  assert.equal(g.stats(0).affinity, 25);
  g.cpu.native.set(GETTER, () => 95);
  assert.equal(g.stats(0).affinity, 100);
});

test("boons are only the equipped weapon's, on the player's own hunter", () => {
  const g = offering(7, 10);
  temper(g, 1);
  assert.equal(g.stats(0).attack, 260);
  g.slot(1, 7);
  assert.equal(g.stats(1).attack, 260, "the same weapon, as the equipped one is boosted");
  g.equip(1);
  assert.equal(g.stats(1).attack, 250, "another of the same, equipped");
  g.equip(0);
  g.slot(2, 8);
  assert.equal(g.stats(2).attack, 250, "the hunter holds another weapon");
  g.cpu.setU8(GAME + 0x28, 1);
  assert.equal(g.stats(0).attack, 250, "another player's hunter");
});

test("only hunts of the weapon's rank notch it, up to what its boons need", () => {
  const g = game();
  // Weapon 7 is G Rank here, 8 Low Rank.
  g.slot(0, 7);
  g.slot(1, 8);
  g.equip(0);
  g.clear({ [RATHALOS]: 1 }, {}, { rank: 1 });
  g.clear({ [RATHALOS]: 1 }, {}, { rank: 2 });
  assert.deepEqual([g.records().get(0)?.notches, g.records().get(0)?.hunts], [0, 2]);
  for (let n = 0; n < 61; n++) g.clear({ [RATHALOS]: 1 });
  assert.equal(g.records().get(0)?.notches, 60);
  g.equip(1);
  for (let n = 0; n < 12; n++) g.clear({ [RATHALOS]: 1 }, {}, { rank: 1 });
  assert.deepEqual([g.records().get(1)?.notches, g.records().get(1)?.hunts], [10, 12]);
});

test("Treasure Hunting, training and challenges are left out", () => {
  const g = game();
  g.slot(0, 8);
  g.equip(0);
  for (const id of [4000, 20000, 22999, 61000]) g.clear({ [RATHALOS]: 1 }, {}, { id });
  assert.equal(g.records().size, 0);
  for (const id of [3999, 10001, 60000, 62000]) g.clear({ [RATHALOS]: 1 }, {}, { id });
  assert.equal(g.records().get(0)?.hunts, 4);
});

test("Equipment Details' list and card show the equipped weapon's name", () => {
  const g = game();
  g.slot(3, 7);
  g.equip(3);
  g.clear({ [RATHALOS]: 1 });
  g.cpu.write(SAVE + WEAPON_HISTORY + 16, Buffer.from("Mercy\0"));
  const list = (type: number, id: number, site = LIST_SITE) => {
    g.call(SMITHY.rf_card_name, site, [0, type, id]);
    return g.cpu.u32(ARGS + 32);
  };
  assert.equal(list(5, 7), 1);
  assert.equal(list(5, 8), 0);
  assert.equal(list(6, 7), 0);
  assert.equal(list(5, 7, 0), 0, "another lookup");
  // Photo mode's gear card asks the same.
  const given = (type: number, id: number) =>
    g.cpu.call(g.symbol("rf_weapon_given_name"), [type, id]) >>> 0;
  assert.equal(g.cpu.string(given(5, 7)), "Mercy");
  assert.equal(given(5, 8), 0);
  // A card of a copy, as Equipment Details opens it, and one that isn't.
  const COPY = 0x09a70000;
  g.cpu.write(COPY, g.cpu.bytes(BOX + 3 * 12, 12));
  assert.equal(g.card(COPY), null);
  g.call(CARD_WINDOW, 0, []);
  assert.equal(g.card(COPY), "Mercy");
});
