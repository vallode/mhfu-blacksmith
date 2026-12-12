/**
 * Harvest all's blob on the CPU, with the farm's Item Box prompt and the
 * field round it (harvest.test.ts); with `sheds`, Farm upgrades' too, with the
 * Renovate menu's builder, purchase and text, and the farm's restock
 * (farm-upgrades.test.ts).
 */
import assert from "node:assert/strict";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { harvestObjects } from "../src/patches/harvest.js";
import { farmUpgradesObjects } from "../src/patches/farm-upgrades.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";

const PRINTER = 0x08b10000;
const SOUNDS = 0x09a10000;
const MESSAGES = 0x09c00000;
const STRINGS = 0x09c10000;
/** EU's addresses (src/patches/harvest.ts on the EU disc; the printer menu.ts's). */
export const EXTERNS = {
  rf_add_to_box: 0x08853abc,
  rf_item_seen: 0x08858f1c,
  rf_can_store: 0x0885c498,
  rf_can_store_object: 0x08a62c50,
  rf_farm: 0x6a238,
  rf_harvest_site: FIRST_CALL_SITE,
  rf_fertilise_site: FIRST_CALL_SITE + 1,
  rf_fertilise_picked_site: FIRST_CALL_SITE + 2,
  rf_buttons: 0x0884fb6c,
  rf_prompt_prefix: 0x09b04de0,
  rf_prompt_print: 0x08891474,
  rf_prompt_format: 0x0893b224,
  rf_prompt_width: 0x08890e48,
  rf_prompt_banner: 0x08838b08,
  rf_prompt_icon: 0x08838e0c,
  rf_printer: 0x08a631a8,
  rf_window: 0x0882f0b8,
  rf_print: 0x0882f2c4,
  rf_item_icon: 0x0882e0d0,
  rf_item_name: 0x08830f00,
  rf_log_object: 0x089cbbec,
  rf_item_sound: 0x088860a0,
  rf_item_sound_object: 0x08a62d90,
  rf_harvest_hunter: 0x088dcebc,
  rf_harvest_players: 0x09a4f0c4,
  rf_box_count: 0x0885c33c,
  rf_box_take: 0x0885bb00,
  rf_held_count: 0x0885c75c,
  rf_held_take: 0x09a93a50,
  rf_flag_test: 0x0884fb38,
  rf_flag_set: 0x0884fac4,
  rf_cast_flag: 0x41,
};
const PLAYERS = 0x09a20000;
export const HUNTER = 0x09a30000;
/** The hunter's stage: Pokke Farm's, and the Gathering Hall's (whose Item Box is the same type). */
const FARM_STAGE = 0x2e;
export const HALL_STAGE = 0x55;
export const FARM = SAVE + EXTERNS.rf_farm;
/** The farm box prompt's lookup of its text (EU), and the lookup. */
const CALL = 0x08836bf8;
const LOOKUP = 0x09a7b790;
const PREFIX_ID = 0x1e;
const TEXT_ID = 0x2c;
export const TRIANGLE = BUTTON.triangle;
/** The field screen's use of a fertiliser, its calls, and the screen. */
const APPLY = 0x09a92118;
const APPLY_CALL = 0x09a91000;
const SCREEN = 0x09a40000;
export const DUNG = 67;
export const DROPPINGS = 68;
export const WORM = 137;
/** × as the blob writes it (UTF-8), read back a byte a character. */
export const TIMES = Buffer.from("\u00d7", "utf8").toString("latin1");

/** Farm upgrades' EU addresses (src/patches/farm-upgrades.ts on the EU disc). */
export const RENOVATE = {
  rf_renovate_build: 0x09a64840,
  rf_renovate_buy: 0x09a65578,
  rf_renovate_name: 0x09a7b7a0,
  rf_renovate_about: 0x09a7b7b0,
  rf_renovate_open: 0x09a659e8,
  rf_renovate_done: 0x09a65a78,
  rf_renovate_icons: 0x09b02e08,
  rf_farm_restock: 0x09c28be8,
};
/** Their calls: the builder's two (opening, after a purchase), the purchase's, the text's, the restock's. */
const RENOVATE_CALLS = [
  { call: 0x09a64338, target: RENOVATE.rf_renovate_build },
  { call: 0x09a6448c, target: RENOVATE.rf_renovate_build },
  { call: 0x09a64484, target: RENOVATE.rf_renovate_buy },
  { call: 0x09a66dc4, target: RENOVATE.rf_renovate_name },
  { call: 0x09a670bc, target: RENOVATE.rf_renovate_about },
  { call: 0x09a61c60, target: RENOVATE.rf_farm_restock },
];
/** The Renovate menu's object, its text's object, and the restock's. */
const MENU = 0x09b18718;
const TEXT_OBJECT = 0x09b20000;
const RESTOCK_OBJECT = 0x09d12340;
/** The game's list (EU, the vanilla kinds in its order) and each kind's price. */
export const GAME_KINDS = [
  2, 3, 5, 6, 7, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
];
const PRICES: Record<number, number> = { 2: 1000, 3: 1500, 5: 2000, 6: 4000, 7: 6000 };
/** Where the game keeps the Pokke Points. */
const POINTS = SAVE + 0x696e8;

export function farm(
  boxRoom = Infinity,
  externs: Record<string, number> = {},
  options: { sheds?: boolean } = {},
) {
  const g = bootBlob({
    objects: options.sheds ? [...harvestObjects(), ...farmUpgradesObjects()] : harvestObjects(),
    externs: { ...EXTERNS, ...(options.sheds ? RENOVATE : {}), ...externs },
    hooks: {
      calls: [
        { call: CALL, target: LOOKUP },
        { call: APPLY_CALL, target: APPLY },
        { call: APPLY_CALL + 0x154, target: APPLY },
        ...(options.sheds ? RENOVATE_CALLS : []),
      ],
    },
  });
  const { cpu, blob } = g;
  const hooks = g.hooks!;
  const reg = (k: number) => cpu.reg[k]! >>> 0;
  cpu.setU32(EXTERNS.rf_log_object, HUD);
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU32(EXTERNS.rf_item_sound_object, SOUNDS);
  cpu.setU32(EXTERNS.rf_can_store_object, 0x08a70000);
  cpu.setU16(EXTERNS.rf_prompt_prefix, PREFIX_ID);
  cpu.setU8(HUD + 0x535, 0xff);
  cpu.setU32(EXTERNS.rf_harvest_players, PLAYERS);
  cpu.setU8(SAVE + 0x28, 1);
  cpu.setU16(HUNTER + 0x29a, FARM_STAGE);
  cpu.native.set(EXTERNS.rf_harvest_hunter, () => {
    assert.deepEqual([reg(4), reg(5)], [PLAYERS, 1]);
    return HUNTER;
  });

  // The game's messages: the button's " :" and the box's text.
  const texts = new Map([
    [PREFIX_ID, " :"],
    [TEXT_ID, "Open Item Box"],
  ]);
  const address = new Map<number, number>();
  let at = STRINGS;
  for (const [id, s] of texts) {
    cpu.write(at, Buffer.from(s + "\0", "latin1"));
    address.set(id, at);
    at += 0x40;
  }
  cpu.native.set(LOOKUP, () => {
    assert.equal(reg(4), MESSAGES);
    return address.get(reg(5))!;
  });
  const drawn: unknown[][] = [];
  cpu.native.set(EXTERNS.rf_prompt_print, () => {
    assert.equal(reg(4), PRINTER);
    assert.equal(reg(7), EXTERNS.rf_prompt_format);
    drawn.push(["print", reg(5), reg(6), cpu.string(reg(8)) + cpu.string(reg(9))]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_prompt_width, () => {
    assert.equal(reg(4), PRINTER);
    return cpu.string(reg(5)).length;
  });
  cpu.native.set(EXTERNS.rf_prompt_banner, () => {
    assert.equal(reg(4), HUD);
    drawn.push(["banner", reg(5), reg(6), reg(7), reg(8), reg(9), reg(10)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_prompt_icon, () => {
    assert.equal(reg(4), HUD);
    drawn.push(["icon", reg(5), reg(6), reg(7), reg(8) | 0, reg(9)]);
    return 0;
  });
  let pressed = 0;
  cpu.native.set(EXTERNS.rf_buttons, () => {
    assert.equal(reg(4), SAVE);
    return pressed;
  });

  const box = new Map<number, number>();
  let room = boxRoom;
  cpu.native.set(EXTERNS.rf_can_store, () => (reg(5) === 999 ? 0 : 1));
  cpu.native.set(EXTERNS.rf_add_to_box, () => {
    assert.equal(reg(4), SAVE);
    assert.equal(reg(7), 0xffff);
    const fits = Math.min(reg(6), room);
    room -= fits;
    if (fits) box.set(reg(5), (box.get(reg(5)) ?? 0) + fits);
    return reg(6) - fits;
  });
  const seen: number[] = [];
  cpu.native.set(EXTERNS.rf_item_seen, () => (seen.push(reg(5)), 0));
  cpu.native.set(EXTERNS.rf_box_count, () => {
    assert.equal(reg(4), 0);
    return box.get(reg(5)) ?? 0;
  });
  cpu.native.set(EXTERNS.rf_box_take, () => {
    assert.equal(reg(4), 0);
    assert.equal(reg(7), 0xffff);
    const item = reg(5);
    const amount = reg(6);
    const have = box.get(item) ?? 0;
    const took = Math.min(have, amount);
    if (took === have) box.delete(item);
    else box.set(item, have - took);
    room += took;
    return amount - took;
  });
  // The Casting Machine's: the pouch's and box's Nets, its take and its save flag.
  const pouch = new Map<number, number>();
  const flags = new Set<number>();
  cpu.native.set(EXTERNS.rf_held_count, () => {
    assert.equal(reg(4), 0x08a70000);
    let out = reg(7);
    let found = 0;
    for (let k = 0; k < reg(6); k++) {
      const item = cpu.u16(reg(5) + k * 2);
      const [inPouch, inBox] = [pouch.get(item) ?? 0, box.get(item) ?? 0];
      if (!inPouch && !inBox) continue;
      cpu.setU16(out, item);
      cpu.setU16(out + 2, inPouch);
      cpu.setU16(out + 4, inBox);
      out += 6;
      found++;
    }
    return found;
  });
  cpu.native.set(EXTERNS.rf_held_take, () => {
    const item = cpu.u16(reg(4) + 0xc);
    const from = cpu.u16(reg(4) + 0xe) > 0 ? pouch : box;
    const have = from.get(item) ?? 0;
    assert.ok(have > 0, "the machine takes a Net it counted");
    if (have === 1) from.delete(item);
    else from.set(item, have - 1);
    if (from === box) room += 1;
    return 0;
  });
  cpu.native.set(EXTERNS.rf_flag_test, () => {
    assert.equal(reg(4), SAVE);
    return flags.has(reg(5)) ? 1 : 0;
  });
  cpu.native.set(EXTERNS.rf_flag_set, () => {
    assert.equal(reg(4), SAVE);
    flags.add(reg(5));
    return 0;
  });
  // The card: its window's title, each row's icon, and each print's text.
  const card: (string | number)[] = [];
  /** Each icon's and print's place. */
  const places: [string | number, number, number][] = [];
  const names = new Map<number, number>();
  cpu.native.set(EXTERNS.rf_window, () => {
    assert.equal(reg(4), HUD);
    card.push(`window ${cpu.string(reg(6))}`);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_item_icon, () => {
    assert.equal(reg(4), HUD);
    card.push(reg(5));
    places.push([reg(5), reg(6), reg(7)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_print, () => {
    assert.equal(reg(4), PRINTER);
    card.push(cpu.string(reg(8)));
    places.push([cpu.string(reg(8)), reg(5), reg(6)]);
    return 0;
  });
  cpu.native.set(EXTERNS.rf_item_name, () => {
    assert.equal(reg(4), SAVE);
    if (!names.has(reg(5))) {
      const at = STRINGS + 0x1000 + names.size * 0x20;
      cpu.write(at, Buffer.from(`Item ${reg(5)}\0`, "latin1"));
      names.set(reg(5), at);
    }
    return names.get(reg(5))!;
  });
  const sounds: number[] = [];
  cpu.native.set(EXTERNS.rf_item_sound, () => {
    assert.equal(reg(4), SOUNDS);
    sounds.push(reg(5));
    return 0;
  });
  g.init();

  const levels = (
    field: number,
    mining: number,
    insects: number,
    mushroom: number,
    honey: number,
  ) => {
    cpu.setU8(FARM, field);
    cpu.setU8(FARM + 2, mining);
    cpu.setU8(FARM + 3, insects);
    cpu.setU8(FARM + 4, mushroom);
    cpu.setU8(FARM + 5, honey);
  };
  const list = (at: number, items: number[]) =>
    items.forEach((it, k) => cpu.setU16(at + k * 2, it));
  const read = (at: number, n: number) => Array.from({ length: n }, (_, k) => cpu.u16(at + k * 2));
  const plot = (k: number, items: [number, number][]) =>
    items.forEach(([it, n], j) => {
      cpu.setU16(FARM + 0xb4 + k * 40 + j * 2, it);
      cpu.setU8(FARM + 0xcc + k * 40 + j, n);
    });
  const seed = (k: number, item?: number) => {
    const addr = FARM + 0xb0 + k * 40;
    if (item !== undefined) cpu.setU16(addr, item);
    return cpu.u16(addr);
  };
  const fertiliser = (k: number, level?: number) => {
    const addr = FARM + 0xb2 + k * 40;
    if (level !== undefined) cpu.setU16(addr, level);
    return cpu.u16(addr);
  };
  // The game's use: the level it adds, to 2 at most.
  const screenItem = () => cpu.u16(SCREEN + 0x50 + 6);
  cpu.native.set(APPLY, () => {
    assert.equal(reg(4), SCREEN);
    const item = screenItem();
    for (let k = 0; k < 3; k++) {
      if (item !== DROPPINGS && k !== cpu.u8(SCREEN + 2)) continue;
      fertiliser(k, Math.min(2, fertiliser(k) + (item === WORM ? 1 : 2)));
    }
    return 0;
  });
  const renovate = options.sheds ? renovateMenu(cpu, reg, plot, seed, hooks.calls) : null;
  /** The player uses `item` on plot `k` at the field. */
  const apply = (k: number, item: number) => {
    cpu.setU8(SCREEN + 2, k);
    cpu.setU8(SCREEN + 3, 1);
    cpu.setU16(SCREEN + 0x50 + 6, item);
    // Wyvern Droppings have their own call; the others' comes after the plot's picked.
    cpu.call(hooks.calls[item === DROPPINGS ? 1 : 2]!, [SCREEN]);
  };
  return {
    cpu,
    renovate,
    apply,
    levels,
    list,
    read,
    plot,
    seed,
    fertiliser,
    box,
    pouch,
    flags,
    /** Builds the Fishing Pier's Casting Machine, or takes it down. */
    machine: (built = true) => cpu.setU8(FARM + 6, built ? 1 : 0),
    seen,
    card,
    places,
    sounds,
    drawn,
    pad: () => {
      cpu.call(blob.symbols.get("rf_hook2")!, [0]);
    },
    /** A frame of the farm box's prompt, with `buttons` pressed: what its lookup gave. */
    prompt: (buttons = 0) => {
      pressed = buttons;
      drawn.length = 0;
      card.length = 0;
      places.length = 0;
      return cpu.call(hooks.calls[0]!, [MESSAGES, TEXT_ID]) >>> 0;
    },
    text: address.get(TEXT_ID)!,
  };
}

/** A row of the Renovate list, as the menu holds it. */
export interface Row {
  price: number;
  status: number;
  kind: number;
}

/**
 * The game's side of the Renovate menu: its builder (`GAME_KINDS`, each done
 * when in `built`), row helpers, purchase and text, and the farm's restock,
 * which grows each plot with a seed and nothing on it (item seed + 1, two).
 */
function renovateMenu(
  cpu: ReturnType<typeof bootBlob>["cpu"],
  reg: (k: number) => number,
  plot: (k: number, items: [number, number][]) => void,
  seed: (k: number, item?: number) => number,
  calls: readonly number[],
) {
  const [openCall, rebuildCall, buyCall, nameCall, aboutCall, restockCall] = calls.slice(3);
  const built = new Set<number>();
  /** The kinds the game lists, in order. */
  const kinds = [...GAME_KINDS];
  const bought: number[] = [];
  const restocked: number[][] = [];
  const icons = RENOVATE.rf_renovate_icons;
  for (let kind = 0; kind < 27; kind++) {
    cpu.setU8(icons + kind * 4, 0x0f);
    cpu.setU8(icons + kind * 4 + 1, 2);
    cpu.setU16(icons + kind * 4 + 2, PRICES[kind] ?? (kind % 5 === 1 || kind % 5 === 4 ? 0 : 3000));
  }
  const row = (k: number) => MENU + 0x1c + k * 12;
  const setRow = (at: number, kind: number, status: number) => {
    cpu.setU32(at, cpu.u16(icons + kind * 4 + 2));
    cpu.setU32(at + 4, status);
    cpu.setU16(at + 8, kind);
  };
  cpu.native.set(RENOVATE.rf_renovate_open, () => {
    assert.equal(reg(4), MENU);
    const price = cpu.u16(icons + reg(6) * 4 + 2);
    setRow(reg(5), reg(6), cpu.u32(POINTS) < price ? 1 : 0);
    return 0;
  });
  cpu.native.set(RENOVATE.rf_renovate_done, () => {
    assert.equal(reg(4), MENU);
    setRow(reg(5), reg(6), 3);
    return 0;
  });
  cpu.native.set(RENOVATE.rf_renovate_build, () => {
    assert.equal(reg(4), MENU);
    cpu.write(MENU + 0x1c, Buffer.alloc(27 * 12));
    if (cpu.u8(MENU + 3)) {
      for (let k = 0; k < 8; k++) setRow(row(k), kinds[k]!, 2);
      cpu.setU32(MENU + 0x10, 8);
    } else {
      kinds.forEach((kind, k) => {
        const price = cpu.u16(icons + kind * 4 + 2);
        setRow(row(k), kind, built.has(kind) ? 3 : cpu.u32(POINTS) < price ? 1 : 0);
      });
      cpu.setU32(MENU + 0x10, kinds.length);
    }
    cpu.setU16(MENU + 0xa, Math.ceil(cpu.u32(MENU + 0x10) / 8));
    return 0;
  });
  // The purchase: the row's price off the points, then its kind's upgrade (the game's only).
  cpu.native.set(RENOVATE.rf_renovate_buy, () => {
    assert.equal(reg(4), MENU);
    if (cpu.u8(MENU + 3)) return 2;
    const at = row(cpu.u32(MENU + 0xc));
    cpu.setU32(POINTS, cpu.u32(POINTS) - cpu.u32(at));
    const kind = cpu.u16(at + 8);
    bought.push(kind);
    if (kinds.includes(kind)) built.add(kind);
    return 2;
  });
  const strings = new Map<string, number>();
  const text = (s: string) => {
    if (!strings.has(s)) {
      const at = TEXT_OBJECT + 0x100 + strings.size * 0x40;
      cpu.write(at, Buffer.from(s + "\0", "latin1"));
      strings.set(s, at);
    }
    return strings.get(s)!;
  };
  cpu.native.set(RENOVATE.rf_renovate_name, () => {
    assert.equal(reg(4), TEXT_OBJECT);
    return text(`Name ${reg(5)}`);
  });
  cpu.native.set(RENOVATE.rf_renovate_about, () => {
    assert.equal(reg(4), TEXT_OBJECT);
    return text(`About ${reg(5)}`);
  });
  cpu.native.set(RENOVATE.rf_farm_restock, () => {
    assert.equal(reg(4), RESTOCK_OBJECT);
    const seeds = [0, 1, 2].map((k) => seed(k));
    restocked.push(seeds);
    seeds.forEach((item, k) => {
      const empty = [0, 1, 2, 3].every((j) => !cpu.u8(FARM + 0xcc + k * 40 + j));
      if (item && empty) plot(k, [[item + 1, 2]]);
    });
    return 0;
  });
  const rows = (): Row[] =>
    Array.from({ length: cpu.u32(MENU + 0x10) }, (_, k) => ({
      price: cpu.u32(row(k)),
      status: cpu.u32(row(k) + 4),
      kind: cpu.u16(row(k) + 8),
    }));
  return {
    built,
    kinds,
    bought,
    restocked,
    points: (n?: number) => {
      if (n !== undefined) cpu.setU32(POINTS, n);
      return cpu.u32(POINTS);
    },
    /** Locks the menu (its +3), as the game's locked list. */
    lock: (locked = true) => cpu.setU8(MENU + 3, locked ? 1 : 0),
    /** Opens the list: its rows. */
    open: () => {
      cpu.call(openCall!, [MENU]);
      return rows();
    },
    rows,
    pages: () => cpu.u16(MENU + 0xa),
    /** Confirms the purchase of row `k`, then the list's rebuilt as the game does. */
    buy: (k: number) => {
      cpu.setU32(MENU + 0xc, k);
      cpu.call(buyCall!, [MENU]);
      cpu.call(rebuildCall!, [MENU]);
      return rows();
    },
    name: (kind: number) => cpu.string(cpu.call(nameCall!, [TEXT_OBJECT, kind]) >>> 0),
    about: (kind: number) => cpu.string(cpu.call(aboutCall!, [TEXT_OBJECT, kind]) >>> 0),
    icon: (kind: number) => [cpu.u8(icons + kind * 4), cpu.u8(icons + kind * 4 + 1)],
    /** A quest's end: the farm's restock. */
    restock: () => cpu.call(restockCall!, [RESTOCK_OBJECT]),
  };
}
