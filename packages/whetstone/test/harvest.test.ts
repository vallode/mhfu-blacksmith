import assert from "node:assert/strict";
import { test } from "node:test";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { FIRST_CALL_SITE, assembleHooks } from "../src/patches/game-hooks.js";
import { harvestObjects } from "../src/patches/harvest.js";
import { Cpu } from "./mips-cpu.js";

const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const SAVE = 0x09999c60;
const HUD = 0x09a04ba0;
const PRINTER = 0x08b10000;
const SOUNDS = 0x09a10000;
const MESSAGES = 0x09c00000;
const STRINGS = 0x09c10000;
/** EU's addresses (src/patches/harvest.ts on the EU disc; the printer menu.ts's). */
const EXTERNS = {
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
const HUNTER = 0x09a30000;
/** The hunter's stage: Pokke Farm's, and the Gathering Hall's (whose Item Box is the same type). */
const FARM_STAGE = 0x2e;
const HALL_STAGE = 0x55;
const FARM = SAVE + EXTERNS.rf_farm;
/** The farm box prompt's lookup of its text (EU), and the lookup. */
const CALL = 0x08836bf8;
const LOOKUP = 0x09a7b790;
const PREFIX_ID = 0x1e;
const TEXT_ID = 0x2c;
const TRIANGLE = 0x1000;
/** The field screen's use of a fertiliser, its calls, and the screen. */
const APPLY = 0x09a92118;
const APPLY_CALL = 0x09a91000;
const SCREEN = 0x09a40000;
const DUNG = 67;
const DROPPINGS = 68;
const WORM = 137;
/** × as the blob writes it (UTF-8), read back a byte a character. */
const TIMES = Buffer.from("\u00d7", "utf8").toString("latin1");

function farm(boxRoom = Infinity, externs: Record<string, number> = {}) {
  const blob = linkBlob([...decodeObjects(RUNTIME_OBJECTS), ...harvestObjects()], BLOB, {
    ...EXTERNS,
    ...externs,
  });
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    [
      { call: CALL, target: LOOKUP },
      { call: APPLY_CALL, target: APPLY },
      { call: APPLY_CALL + 0x154, target: APPLY },
    ],
  );
  cpu.load(HOOKS, hooks.code);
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
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);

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

test("the prompt gets a second line while the farm holds anything", () => {
  const f = farm();
  f.levels(0, 0, 0, 0, 0);
  assert.equal(f.prompt(), f.text, "the game's lookup, as it was");
  assert.deepEqual(f.drawn, [], "an empty farm: the game's prompt alone");

  f.list(FARM + 0x08, [100]);
  assert.equal(f.prompt(), f.text);
  const width = ("Harvest All to Item Box".length + 4) * 7 + 0x24;
  assert.deepEqual(f.drawn, [
    ["print", 0x24, 0x22, " :Harvest All to Item Box"],
    ["banner", 0, 0x20, width, 0x10, 0x801d3905, 0],
    ["icon", 0x10, 0x20, 0x34, -1, 0x14],
  ]);
  assert.equal(f.box.size, 0, "nothing sent without △");
});

test("the Gathering Hall's Item Box: the game's prompt alone, and △ takes nothing", () => {
  const f = farm();
  f.levels(0, 0, 0, 0, 0);
  f.list(FARM + 0x08, [100]);
  f.cpu.setU16(HUNTER + 0x29a, HALL_STAGE);
  assert.equal(f.prompt(TRIANGLE), f.text, "the game's lookup, as it was");
  assert.deepEqual(f.drawn, []);
  assert.equal(f.box.size, 0);
  assert.deepEqual(f.read(FARM + 0x08, 1), [100]);
});

test("△ sends every spot the farm has to the Item Box", () => {
  const f = farm();
  f.levels(1, 1, 0, 2, 1);
  f.list(FARM + 0x08, [100, 100, 101, 0]); // mining point 0
  f.list(FARM + 0x10, [102, 0, 0, 0]); // mining point 1
  f.list(FARM + 0x18, [103, 103, 103, 103]); // mining point 2: not built
  f.list(FARM + 0x30, [110, 111, 0, 0]); // insect thicket 0
  f.list(FARM + 0x38, [112, 0, 0, 0]); // thicket 1: not built
  f.list(FARM + 0x58, [120, 120, 0, 0, 0, 0, 0, 0]); // tree level 1: not this one
  f.list(FARM + 0x68, [121, 121, 122, 0, 0, 0, 0, 0]); // tree level 2
  f.list(FARM + 0x88, [130, 130, 0, 0, 0, 0]); // hive level 1
  f.plot(0, [
    [140, 3],
    [141, 1],
  ]);
  f.plot(1, [[142, 2]]);
  f.plot(2, [[143, 5]]); // plot 2: not dug
  assert.equal(f.prompt(TRIANGLE), f.text);
  assert.deepEqual(Object.fromEntries(f.box), {
    100: 2,
    101: 1,
    102: 1,
    110: 1,
    111: 1,
    121: 2,
    122: 1,
    130: 2,
    140: 3,
    141: 1,
    142: 2,
  });
  assert.deepEqual(f.read(FARM + 0x08, 8), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(f.read(FARM + 0x18, 4), [103, 103, 103, 103], "what isn't built stays");
  assert.deepEqual(f.read(FARM + 0x38, 1), [112]);
  assert.deepEqual(f.read(FARM + 0x58, 2), [120, 120]);
  assert.equal(f.cpu.u16(FARM + 0xb4 + 80), 143);
  assert.deepEqual(f.read(FARM + 0xb4, 2), [0, 0]);
  assert.equal(f.cpu.u8(FARM + 0xcc), 0);
  // A card: each kind's icon, name and count (two columns, so all of them).
  const row = (item: number, n: number) => [item, `Item ${item}`, `~C05${TIMES}${n}~C00`];
  assert.deepEqual(f.card, [
    "window Harvested",
    ...row(140, 3),
    ...row(141, 1),
    ...row(142, 2),
    ...row(100, 2),
    ...row(101, 1),
    ...row(102, 1),
    ...row(110, 1),
    ...row(111, 1),
    ...row(121, 2),
    ...row(122, 1),
    ...row(130, 2),
    "~B01 :Close",
  ]);
  // It stays on the following frames, until × closes it.
  f.prompt();
  assert.equal(f.card[0], "window Harvested");
  f.prompt(0x4000);
  assert.deepEqual(f.card, []);
  assert.deepEqual(f.sounds, [140]);
  assert.equal(f.seen.length, 14, "after each send, as the game");

  // Only what isn't built is left: no second line.
  f.levels(0, 0, 0, 0, 0);
  f.list(FARM + 0x18, [0, 0, 0, 0]);
  f.list(FARM + 0x38, [0]);
  f.list(FARM + 0x58, [0, 0]);
  f.cpu.setU16(FARM + 0xb4 + 80, 0);
  f.prompt(TRIANGLE);
  assert.deepEqual(f.drawn, []);
});

test("the farm's Dung, a single item at +0xAC with no level, is harvested too", () => {
  const f = farm();
  f.levels(0, 0, 0, 0, 0);
  f.cpu.setU16(FARM + 0xac, DUNG);
  f.cpu.setU16(FARM + 0xae, 0x3ff); // as in a real save
  f.prompt();
  assert.equal(f.drawn.length, 3, "Dung alone shows the second line");
  f.prompt(TRIANGLE);
  assert.deepEqual(Object.fromEntries(f.box), { [DUNG]: 1 });
  assert.equal(f.cpu.u16(FARM + 0xac), 0);
  assert.equal(f.cpu.u16(FARM + 0xae), 0x3ff, "the next word is left alone");

  f.prompt(0x4000);
  f.prompt();
  assert.deepEqual(f.drawn, [], "nothing left: the game's prompt alone");
});

test("Dung that doesn't fit stays on the farm", () => {
  const f = farm(0);
  f.levels(0, 0, 0, 0, 0);
  f.cpu.setU16(FARM + 0xac, DUNG);
  f.prompt(TRIANGLE);
  assert.equal(f.box.get(DUNG) ?? 0, 0);
  assert.equal(f.cpu.u16(FARM + 0xac), DUNG);
  assert.deepEqual(f.card, [
    "window Harvested",
    "Nothing fit in the Item Box.",
    "~B01 :Close",
    "~C02Item Box full, 1 left~C00",
  ]);
  f.prompt();
  assert.equal(f.drawn.length, 3, "the Dung left keeps the second line");
});

test("what doesn't fit stays at the front of its spot", () => {
  const f = farm(3);
  f.levels(0, 0, 0, 0, 0);
  f.list(FARM + 0x08, [100, 999, 101, 102]);
  f.plot(0, [[140, 4]]);
  f.prompt(TRIANGLE);
  // The plot first: 3 of its 4 fit, then nothing.
  assert.deepEqual(Object.fromEntries(f.box), { 140: 3 });
  assert.equal(f.cpu.u16(FARM + 0xb4), 140);
  assert.equal(f.cpu.u8(FARM + 0xcc), 1);
  assert.deepEqual(f.read(FARM + 0x08, 4), [100, 999, 101, 102], "999 the box never takes");
  assert.deepEqual(f.card, [
    "window Harvested",
    ...[140, "Item 140", `~C05${TIMES}3~C00`],
    "~B01 :Close",
    "~C02Item Box full, 5 left~C00",
  ]);
});

test("a full box: nothing taken, and the card says so", () => {
  const f = farm(0);
  f.levels(0, 0, 0, 0, 0);
  f.list(FARM + 0x08, [100, 101]);
  f.prompt(TRIANGLE);
  assert.deepEqual(f.read(FARM + 0x08, 2), [100, 101]);
  assert.deepEqual(f.card, [
    "window Harvested",
    "Nothing fit in the Item Box.",
    "~B01 :Close",
    "~C02Item Box full, 2 left~C00",
  ]);
  assert.deepEqual(f.sounds, []);
});

test("more kinds than the card holds: two columns of nine, the rest counted", () => {
  const f = farm(20);
  f.levels(1, 0, 0, 0, 0);
  const kinds = Array.from({ length: 22 }, (_, k): [number, number] => [200 + k, 1]);
  f.plot(0, kinds.slice(0, 12));
  f.plot(1, kinds.slice(12));
  f.prompt(TRIANGLE);
  const at = (what: string | number) => f.places.find(([p]) => p === what)?.slice(1);
  assert.equal(f.places.filter(([p]) => typeof p === "number").length, 18);
  // Down the left column, then the right one beside it.
  assert.deepEqual(at(200), [28, 80]);
  assert.deepEqual(at(208), [28, 208]);
  assert.deepEqual(at(209), [240, 80]);
  assert.deepEqual(at(217), [240, 208]);
  // The box full too: both are said, on rows of their own.
  assert.deepEqual(at("...and 2 more kinds"), [28, 225]);
  assert.deepEqual(at("~B01 :Close"), [28, 241]);
  assert.deepEqual(at("~C02Item Box full, 2 left~C00"), [240, 241]);
});

test("replants each emptied field plot with its last planted seed from the Item Box", () => {
  const f = farm();
  f.levels(1, 0, 0, 0, 0); // plots 0 and 1 built; plot 2 not built
  // Player plants seeds at the field: pad records them.
  f.seed(0, 140);
  f.seed(1, 145);
  f.seed(2, 149); // unbuilt: ignored
  f.pad();

  // After a quest, the farm's restock grows crops; the seeds stay in the plots.
  f.fertiliser(0, 2);
  f.plot(0, [
    [140, 3],
    [141, 1],
  ]);
  f.plot(1, [[142, 2]]);
  // Plot 1's seed (145) is not in the box; plot 0's (140) comes from the harvest itself.
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 140, "plot 0 replanted using a seed from the box");
  assert.equal(f.box.get(140), 2, "one seed taken from the box");
  assert.equal(f.fertiliser(0), 0, "never fertilised");
  assert.equal(f.seed(1), 0, "plot 1 stays empty without its seed in the box");
  assert.equal(f.seed(2), 149, "unbuilt plot stays untouched");

  // Switching seed on plot 1 updates what's remembered; an already-planted plot isn't charged twice.
  f.box.set(146, 5);
  f.seed(1, 146);
  f.pad();
  f.list(FARM + 0x08, [100]); // something else to harvest while plot 1 already has a seed
  f.prompt(TRIANGLE);
  assert.equal(f.seed(1), 146);
  assert.equal(f.box.get(146), 5, "already-planted plot does not take another seed");
});

test("a partially harvested plot is not replanted until it is empty", () => {
  const f = farm(3);
  f.levels(0, 0, 0, 0, 0);
  f.box.set(140, 2);
  f.seed(0, 140);
  f.fertiliser(0, 2);
  f.pad();
  f.plot(0, [[141, 4]]);
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 140, "still has 1 item left, so the planting stays");
  assert.equal(f.fertiliser(0), 2);
  assert.equal(f.box.get(140), 2, "and not replanted");
});

test("a planted plot with nothing grown keeps its seed and fertiliser", () => {
  const f = farm();
  f.levels(0, 0, 0, 0, 0);
  f.seed(0, 140);
  f.fertiliser(0, 2);
  f.box.set(140, 2);
  f.list(FARM + 0x08, [100]);
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 140);
  assert.equal(f.fertiliser(0), 2);
  assert.equal(f.box.get(140), 2);
});

test("without the box's count, an emptied plot isn't replanted", () => {
  const f = farm(Infinity, { rf_box_count: 0 });
  f.levels(1, 0, 0, 0, 0);
  f.seed(0, 140);
  f.pad();
  f.seed(0, 0);
  f.plot(0, [[140, 1]]);
  f.cpu.native.set(0, () => {
    throw new Error("called 0");
  });
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 0, "the plot stays empty");
  assert.equal(f.box.get(140), 1, "the seed isn't taken");
});

test("without the box's take, an emptied plot isn't replanted", () => {
  const f = farm(Infinity, { rf_box_take: 0 });
  f.levels(1, 0, 0, 0, 0);
  f.seed(0, 140);
  f.pad();
  f.seed(0, 0);
  f.plot(0, [[140, 1]]);
  f.cpu.native.set(0, () => {
    throw new Error("called 0");
  });
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 0, "the plot stays empty");
  assert.equal(f.box.get(140), 1, "the seed isn't taken");
});

/** Three field plots planted with seed 140. */
function planted() {
  const f = farm();
  f.levels(2, 0, 0, 0, 0);
  for (let k = 0; k < 3; k++) f.seed(k, 140);
  const levels = () => [0, 1, 2].map((k) => f.fertiliser(k));
  const left = (...items: number[]) => items.map((item) => f.box.get(item) ?? 0);
  /** The crops grow after a quest, and △ harvests them. */
  const harvest = () => {
    f.pad();
    for (let k = 0; k < 3; k++) f.plot(k, [[140, 2]]);
    f.prompt(TRIANGLE);
  };
  return { ...f, harvest, levels, left };
}

test("a replanted plot gets what was last put on it", () => {
  const f = planted();
  f.apply(0, DUNG);
  f.apply(1, WORM);
  f.apply(1, WORM);
  for (const item of [DUNG, DROPPINGS, WORM]) f.box.set(item, 5);
  f.harvest();
  assert.deepEqual(f.levels(), [2, 2, 0]);
  assert.deepEqual(f.left(DUNG, DROPPINGS, WORM), [4, 5, 3]);
});

test("one Wyvern Droppings does every replanted plot", () => {
  const f = planted();
  f.apply(0, DROPPINGS);
  f.box.set(DROPPINGS, 3);
  f.harvest();
  assert.deepEqual(f.levels(), [2, 2, 2]);
  assert.deepEqual(f.left(DROPPINGS), [2]);
});

test("a single Worm stays a single Worm", () => {
  const f = planted();
  f.apply(2, WORM);
  f.box.set(WORM, 5);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 0, 1]);
  assert.deepEqual(f.left(WORM), [4]);
});

test("no other fertiliser stands in, and a box run short doesn't forget", () => {
  const f = planted();
  f.apply(0, DUNG);
  f.apply(1, WORM);
  f.apply(1, WORM);
  f.box.set(DROPPINGS, 2);
  f.box.set(WORM, 1);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 1, 0]);
  assert.deepEqual(f.left(DUNG, DROPPINGS, WORM), [0, 2, 0]);
  f.box.set(DUNG, 1);
  f.box.set(WORM, 2);
  f.harvest();
  assert.deepEqual(f.levels(), [2, 2, 0]);
  assert.deepEqual(f.left(DUNG, DROPPINGS, WORM), [0, 2, 0]);
});

test("Droppings run out: nothing is spent in their place", () => {
  const f = planted();
  f.apply(0, DROPPINGS);
  f.box.set(DUNG, 3);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 0, 0]);
  assert.deepEqual(f.left(DUNG), [3]);
});

test("a planting left unfertilised is replanted unfertilised", () => {
  const f = planted();
  f.apply(0, DUNG);
  f.pad();
  // The player harvests by hand and plants again, without fertiliser.
  f.fertiliser(0, 0);
  f.box.set(DUNG, 3);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 0, 0]);
  assert.deepEqual(f.left(DUNG), [3]);
});

test("a plot short of fertiliser, then planted by hand without, takes none", () => {
  const f = planted();
  f.apply(0, DUNG);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 0, 0]);
  // The player harvests by hand, then plants again without fertiliser.
  f.seed(0, 0);
  f.pad();
  f.seed(0, 140);
  f.box.set(DUNG, 3);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 0, 0]);
  assert.deepEqual(f.left(DUNG), [3]);
});

test("replanting's Wyvern Droppings don't change what the other plots remember", () => {
  const f = planted();
  f.apply(0, DROPPINGS);
  // Plot 1 is planted again with one Worm.
  f.fertiliser(1, 0);
  f.apply(1, WORM);
  f.box.set(DROPPINGS, 1);
  f.box.set(WORM, 5);
  f.harvest();
  assert.deepEqual(f.levels(), [2, 2, 2]);
  assert.deepEqual(f.left(DROPPINGS, WORM), [0, 5]);
  f.harvest();
  assert.deepEqual(f.levels(), [0, 1, 0]);
  assert.deepEqual(f.left(WORM), [4]);
});

test("a use that raises nothing on a plot isn't noted there", () => {
  const f = planted();
  f.apply(0, DUNG);
  f.apply(0, WORM);
  f.apply(1, DROPPINGS);
  f.box.set(DUNG, 2);
  f.harvest();
  assert.deepEqual(f.levels(), [2, 0, 0], "plot 0 still remembers its Dung");
  assert.deepEqual(f.left(DUNG), [1]);
});

test("fertiliser put on an empty plot isn't spent again when it's replanted", () => {
  const f = planted();
  f.pad();
  f.seed(0, 0);
  f.apply(0, DUNG);
  f.box.set(DUNG, 2);
  f.list(FARM + 0x08, [100]);
  f.box.set(140, 1);
  f.prompt(TRIANGLE);
  assert.equal(f.seed(0), 140);
  assert.deepEqual(f.levels(), [2, 0, 0]);
  assert.deepEqual(f.left(DUNG), [2]);
  f.harvest();
  assert.deepEqual(f.levels(), [2, 0, 0]);
  assert.deepEqual(f.left(DUNG), [1]);
});

const NET = 76;
const FISH = new Set([229, 230, 231, 232, 233, 234, 235, 236, 239, 240, 243, 244, 245, 470, 476]);
/** The farm's box after a cast: its fish. */
const caught = (box: Map<number, number>) => [...box].filter(([item]) => item !== NET);

/** An empty farm with the Casting Machine built and a Net in the box. */
function pier(externs: Record<string, number> = {}, boxRoom = Infinity) {
  const f = farm(boxRoom, externs);
  f.levels(0, 0, 0, 0, 0);
  f.machine();
  f.box.set(NET, 3);
  return f;
}

test("△ casts the Casting Machine once a quest with a Net from the box", () => {
  const f = pier();
  assert.equal(f.prompt(), f.text);
  assert.equal(f.drawn.length, 3, "a cast to make is enough for the second line");
  f.prompt(TRIANGLE);
  assert.equal(f.box.get(NET), 2, "one Net");
  const fish = caught(f.box);
  assert.ok(fish.length >= 1 && fish.length <= 2 && fish.every(([item]) => FISH.has(item)));
  const total = fish.reduce((n, [, c]) => n + c, 0);
  assert.ok(total >= 1 && total <= 6, `${total} fish in 1-2 draws of 1-3`);
  assert.ok(f.seen.length >= 1, "the catch is marked seen");
  assert.deepEqual([...f.flags], [0x41], "the machine is under maintenance");

  f.prompt(0x4000);
  f.prompt(TRIANGLE);
  assert.equal(f.box.get(NET), 2, "no second cast until the next quest");
  assert.deepEqual(f.drawn, [], "nothing left to do: no second line");

  f.flags.clear(); // the farm's restock after a quest
  f.prompt(TRIANGLE);
  assert.equal(f.box.get(NET), 1, "a cast again after the restock");
});

test("the cast spends a Net from the pouch before the box's, as the machine does", () => {
  const f = pier();
  f.pouch.set(NET, 2);
  f.prompt(TRIANGLE);
  assert.equal(f.pouch.get(NET), 1);
  assert.equal(f.box.get(NET), 3);
  assert.ok(caught(f.box).length >= 1, "the catch goes to the box");
});

test("a Net in the pouch alone is enough for a cast", () => {
  const f = pier();
  f.box.delete(NET);
  f.pouch.set(NET, 1);
  f.prompt();
  assert.equal(f.drawn.length, 3);
  f.prompt(TRIANGLE);
  assert.equal(f.pouch.has(NET), false);
  assert.ok(caught(f.box).length >= 1);
});

test("no cast without a Net", () => {
  const f = pier();
  f.box.delete(NET);
  f.prompt();
  assert.deepEqual(f.drawn, [], "no Net, nothing else on the farm: no second line");
  f.prompt(TRIANGLE);
  assert.equal(f.box.size, 0);
  assert.equal(f.flags.size, 0);
});

test("no cast without a Casting Machine", () => {
  const f = pier();
  f.machine(false);
  f.prompt();
  assert.deepEqual(f.drawn, []);
  f.prompt(TRIANGLE);
  assert.equal(f.box.get(NET), 3);
  assert.equal(caught(f.box).length, 0);
});

test("no cast when the machine was used since the last quest", () => {
  const f = pier();
  f.flags.add(0x41);
  f.prompt();
  assert.deepEqual(f.drawn, []);
  f.list(FARM + 0x08, [100]);
  f.prompt(TRIANGLE);
  assert.equal(f.box.get(NET), 3, "the farm is harvested, the Net stays");
  assert.equal(f.box.get(100), 1);
  assert.equal(caught(f.box).length, 1);
});

test("no cast when the box can't take the catch: the Net stays and the machine is free", () => {
  const f = pier({}, 0);
  f.prompt(TRIANGLE);
  assert.ok(
    f.card.some((line) => /^~C02Item Box full, [1-6] left~C00$/.test(String(line))),
    "the card counts the catch as left",
  );
  assert.equal(f.box.get(NET), 3);
  assert.equal(caught(f.box).length, 0);
  assert.equal(f.flags.size, 0);
});

for (const missing of [
  "rf_held_count",
  "rf_held_take",
  "rf_flag_test",
  "rf_flag_set",
  "rf_box_take",
]) {
  test(`no cast on a disc without ${missing}`, () => {
    const f = pier({ [missing]: 0 });
    f.prompt();
    assert.deepEqual(f.drawn, [], "no second line for a cast it can't make");
    f.prompt(TRIANGLE);
    assert.equal(f.box.get(NET), 3);
    assert.equal(caught(f.box).length, 0);
    assert.equal(f.flags.size, 0);
  });
}

/** The pier's fish by level (the farm stage's first three fish tables). */
const PIER = [
  [229, 230, 231, 232, 233, 240, 244],
  [231, 232, 233, 234, 235, 236, 240, 244],
  [234, 235, 236, 240, 244],
];
/** The pier's own bait left (the farm's `+7`). */
const pierBait = (f: ReturnType<typeof farm>, n?: number) => {
  if (n !== undefined) f.cpu.setU8(FARM + 7, n);
  return f.cpu.u8(FARM + 7);
};
/** The box's fish: how many in all, and whether each is from the pier's `level`. */
const pierCatch = (f: ReturnType<typeof farm>, level: number) => {
  const fish = [...f.box].filter(([item]) => PIER.flat().includes(item));
  assert.ok(
    fish.every(([item]) => PIER[level]!.includes(item)),
    `level ${level}'s fish`,
  );
  return fish.reduce((n, [, c]) => n + c, 0);
};

/** An empty farm (no Casting Machine) with the pier's `bait` left. */
function pond(bait: number, boxRoom = Infinity) {
  const f = farm(boxRoom);
  f.levels(0, 0, 0, 0, 0);
  pierBait(f, bait);
  return f;
}

test("△ fishes the pier: a fish for each of its own baits, none of the hunter's", () => {
  const f = pond(3);
  f.box.set(WORM, 5);
  f.pouch.set(WORM, 2);
  f.prompt();
  assert.equal(f.drawn.length, 3, "the pier's bait is enough for the second line");
  f.prompt(TRIANGLE);
  assert.equal(pierCatch(f, 0), 3);
  assert.equal(pierBait(f), 0);
  assert.equal(f.box.get(WORM), 5, "the hunter's bait stays");
  assert.equal(f.pouch.get(WORM), 2);
  assert.ok(f.card.some((line) => typeof line === "number" && PIER[0]!.includes(line)));
  f.prompt(0x4000);
  f.prompt();
  assert.deepEqual(f.drawn, [], "no bait left at the pier: no second line");
});

test("no fishing with no bait left at the pier", () => {
  const f = pond(0);
  f.prompt();
  assert.deepEqual(f.drawn, []);
  f.list(FARM + 0x08, [100]);
  f.prompt(TRIANGLE);
  assert.equal(pierCatch(f, 0), 0);
  assert.equal(pierBait(f), 0);
});

test("each pier level fishes its own table", () => {
  for (const [level, table] of [
    [1, 1],
    [2, 2],
    [7, 2],
  ] as const) {
    const f = pond(9);
    f.cpu.setU8(FARM + 1, level);
    f.prompt(TRIANGLE);
    assert.equal(pierCatch(f, table), 9, `level ${level}`);
  }
});

test("a full box: the pier keeps its bait", () => {
  const f = pond(3, 0);
  f.prompt(TRIANGLE);
  assert.equal(pierBait(f), 3);
  assert.ok(f.card.includes("~C02Item Box full, 3 left~C00"));
});

test("a box that fills on the way: what's caught stays caught, the rest of the bait waits", () => {
  const f = pond(3, 2);
  f.prompt(TRIANGLE);
  assert.equal(pierCatch(f, 0), 2);
  assert.equal(pierBait(f), 1);
});
