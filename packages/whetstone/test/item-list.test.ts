/**
 * The Item List (`src/patches/item-list.ts`, `blob/item-list.c`): Reference's
 * fourth row and the book it opens, read from the committed table.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeObjects } from "../src/blob/link.js";
import { DISC_PAGE_OBJECTS } from "../src/blob/disc-page-object.js";
import { LIST_DRAW_CODE, LIST_RUN_CODE } from "../src/patches/bestiary.js";
import { DISC_PAGE_BYTES } from "../src/patches/disc-page.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import {
  NAV_AT,
  NAV_CODE,
  RUN_START,
  findJewelCreate,
  findReferenceCalls,
  itemListLines,
  itemListObjects,
  itemListTable,
} from "../src/patches/item-list.js";
import { BUTTON as B, GAME_TASK, HUD, SAVE, bootBlob, elfWith } from "./game.js";

const jal = (to: number) => (0x0c000000 | ((to >>> 2) & 0x03ffffff)) >>> 0;

/** Reference's code, where EU has it, and what calls it. */
const OPENED = 0x0881ea9c;
const RUN = OPENED + RUN_START;
const DRAW = 0x088180cc;
const LIST = 0x0882f9a8;
const TEMPLATE = 0x0883b000;
const CALLERS = { run: [0x08835138, 0x08836000], draw: [0x088347bc, 0x08836100] } as const;
function eboot(edit: readonly (readonly [number, number])[] = []): Buffer {
  const drawCode: number[] = [...LIST_DRAW_CODE];
  drawCode[13] = 0x3c050000 | ((TEMPLATE + 0x8000) >>> 16);
  drawCode[15] = 0x24a50000 | (TEMPLATE & 0xffff);
  return elfWith(
    [
      [RUN, 0x27bdffe0],
      [OPENED, LIST_RUN_CODE],
      [OPENED + NAV_AT, [NAV_CODE[0], NAV_CODE[1], jal(0x0881f000), NAV_CODE[3]]],
      [DRAW, drawCode],
      [DRAW + 0x68, [jal(LIST), 0x00004821]],
      [TEMPLATE + 8, 3 << 16],
      ...CALLERS.run.map((at) => [at, jal(RUN)] as const),
      ...CALLERS.draw.map((at) => [at, jal(DRAW)] as const),
      ...edit,
    ],
    { size: 0x3c000 },
  );
}

test("hook 8 takes Reference's runs, draws and list, and its cursor gets a fourth row", () => {
  const elf = eboot();
  const found = findReferenceCalls(elf);
  assert.ok(typeof found === "object", String(found));
  assert.deepEqual(
    found.calls.map(({ call, target }) => [call, target]),
    [
      ...CALLERS.run.map((at) => [at, RUN]),
      ...CALLERS.draw.map((at) => [at, DRAW]),
      [DRAW + 0x68, LIST],
    ],
  );
  assert.equal(elf.readUInt16LE(found.rowsAt), 3);
  assert.equal(elf.readUInt32LE(found.rowsAt), NAV_CODE[3]);
});

test("an EBOOT whose Reference is otherwise is left alone, and says why", () => {
  for (const [what, edit] of [
    ["run", [OPENED + 0xc, 0]],
    ["its start", [RUN, 0]],
    ["cursor", [OPENED + NAV_AT + 12, 0x24070004]],
    ["the list's call", [DRAW + 0x68, 0]],
    ["row count", [TEMPLATE + 8, 4 << 16]],
    ["a run's caller", [CALLERS.run[1], 0]],
    ["a draw's caller", [CALLERS.draw[1], 0]],
  ] as const) {
    assert.equal(typeof findReferenceCalls(eboot([edit])), "string", what);
  }
});

test("the decorations' create entries are taken only whole and in the EBOOT's memory", () => {
  const elf = elfWith([], { vaddr: 0x08804000, offset: 0x100, size: 0x20000 });
  const find = (offset: number) =>
    findJewelCreate({ eboot: elf, resolver: { resolve: () => offset } });
  const start = 0x100;
  const at = find(start);
  assert.ok(typeof at === "number", String(at));
  const jewels = at - 0x08804000;
  const last = 0x20000 - jewels - 192 * 26;
  assert.equal(find(start + last), at + last, "up to the segment's end");
  assert.match(String(find(start + last + 1)), /isn't where expected/);
  assert.match(String(find(start - jewels - 1)), /isn't where expected/);
  const unread = () => {
    throw new Error("no such table");
  };
  assert.match(
    String(findJewelCreate({ eboot: elf, resolver: { resolve: unread } })),
    /can't be read/,
  );
  assert.match(
    String(findJewelCreate({ eboot: Buffer.alloc(16), resolver: { resolve: unread } })),
    /isn't an ELF/,
  );
});

const PRINTER = 0x08b10000;
const NAMES = 0x08b20000;
const TABLES = 0x08c00000;
const EXTERNS = {
  rf_fill: 0x0882d8dc,
  rf_printer: 0x08a631a8,
  rf_print: 0x088920a8,
  rf_window: 0x0882fc50,
  rf_hud_sprite: 0x0882af70,
  rf_hud_sprites: 0x089391a8,
  rf_item_icon: 0x0882b000,
  rf_equipment_icon: 0x0882b100,
  rf_help_rect: 0x08939f00,
  rf_sound_object: 0x08a62d8c,
  rf_sound: 0x08870000,
  rf_items_site: FIRST_CALL_SITE,
  rf_game_task: GAME_TASK,
  rf_items_values: TABLES,
  rf_items_armor: TABLES + 0x10000,
  rf_items_weapons: TABLES + 0x20000,
  rf_items_jewels: TABLES + 0x30000,
  rf_items_melee_upgrades: TABLES + 0x40000,
  rf_items_ranged_upgrades: TABLES + 0x50000,
  rf_items_ranged_values: TABLES + 0x60000,
  rf_items_model_type: TABLES + 0x70000,
};
/** The game's name getters: what each names, as the tests read it. */
const GETTERS = {
  rf_items_name: "Item",
  rf_items_about: "About item",
  rf_items_melee_name: "Melee",
  rf_items_ranged_name: "Ranged",
  rf_items_head_name: "Head",
  rf_items_chest_name: "Chest",
  rf_items_arms_name: "Arms",
  rf_items_waist_name: "Waist",
  rf_items_legs_name: "Legs",
} as const;
const GETTER_AT = Object.fromEntries(
  Object.keys(GETTERS).map((name, k) => [name, 0x08850000 + k * 0x10]),
) as Record<keyof typeof GETTERS, number>;

const OPEN = HUD + 0x57e;
const ROW = HUD + 0x57f;
const HELP = HUD + 0x5fc;

type Setup = {
  sprites?: boolean;
  dummy?: string;
  about?: string;
  /** More pouch slots, linked: how many, with the live pouch at `LIVE`. */
  slots?: number;
};
const POUCH = { rf_pouch_live: 0x08850100, rf_pouch_size: 0x08850110, rf_pouch_home: 0x08850120 };
const LIVE = 0x08d00000;
function book({ sprites = true, dummy, about, slots }: Setup = {}) {
  const externs: Record<string, number> = { ...EXTERNS, ...GETTER_AT, ...(slots ? POUCH : {}) };
  if (!sprites) {
    delete externs.rf_window;
    delete externs.rf_hud_sprite;
    delete externs.rf_hud_sprites;
  }
  const g = bootBlob({
    objects: [...itemListObjects(), ...decodeObjects(DISC_PAGE_OBJECTS)],
    externs,
    data: { rf_items: itemListTable() },
    disc: { rf_items_lines: itemListLines() },
    hooks: {
      calls: [
        { call: CALLERS.run[0], target: RUN },
        { call: CALLERS.run[1], target: RUN },
        { call: CALLERS.draw[0], target: DRAW },
        { call: CALLERS.draw[1], target: DRAW },
        { call: DRAW + 0x68, target: LIST },
      ],
    },
    stubs: [
      EXTERNS.rf_sound,
      EXTERNS.rf_item_icon,
      EXTERNS.rf_equipment_icon,
      EXTERNS.rf_hud_sprite,
    ],
  });
  const { cpu, arg } = g;
  const calls = g.hooks!.calls;
  if (slots) {
    cpu.native.set(POUCH.rf_pouch_live, () => LIVE);
    cpu.native.set(POUCH.rf_pouch_size, () => slots);
    cpu.native.set(POUCH.rf_pouch_home, () => 0);
  }
  cpu.setU32(EXTERNS.rf_printer, PRINTER);
  cpu.setU8(HUD + 0x534, 10);
  cpu.setU8(PRINTER + 0x12f, 3);
  let text = NAMES;
  const made = new Map<string, number>();
  for (const [getter, kind] of Object.entries(GETTERS)) {
    cpu.native.set(GETTER_AT[getter as keyof typeof GETTERS], () => {
      let name = `${kind} ${arg(1)}`;
      if (name === dummy) name = "dummy";
      if (about !== undefined && getter === "rf_items_about") name = about;
      let at = made.get(name);
      if (at === undefined) {
        at = text;
        made.set(name, at);
        cpu.write(at, Buffer.from(`${name}\0`));
        text += Buffer.byteLength(name) + 1;
      }
      return at;
    });
  }
  let prints: { x: number; y: number; text: string; colour: number }[] = [];
  let fills = 0;
  const windows: string[] = [];
  cpu.native.set(EXTERNS.rf_print, () => {
    const format = cpu.string(arg(3));
    const said = format === "%s" ? cpu.string(cpu.reg[8]! >>> 0) : format;
    prints.push({ x: arg(1) | 0, y: arg(2) | 0, text: said, colour: cpu.u8(PRINTER + 0x12e) });
    return 0;
  });
  cpu.native.set(EXTERNS.rf_fill, () => {
    fills++;
    return 0;
  });
  cpu.native.set(EXTERNS.rf_window, () => {
    if (arg(2)) windows.push(cpu.string(arg(2)));
    return 0;
  });
  const game: { buttons: number[]; rows: number[]; names: number[][]; draws: number } = {
    buttons: [],
    rows: [],
    names: [],
    draws: 0,
  };
  cpu.native.set(RUN, () => {
    game.buttons.push(arg(1));
    return 0;
  });
  cpu.native.set(DRAW, () => {
    game.draws++;
    return 0;
  });
  cpu.native.set(LIST, () => {
    const t = arg(1);
    const names = cpu.u32(t + 12);
    game.rows.push(cpu.u16(t + 10));
    game.names.push([0, 1, 2, 3].map((k) => cpu.u16(names + k * 2)));
    return 0;
  });
  g.init(0, SAVE);
  const page = {
    cpu,
    disc: g.disc!,
    game,
    calls,
    /** What was last drawn. */
    get texts() {
      return prints.map((p) => p.text);
    },
    get prints() {
      return prints;
    },
    get fills() {
      return fills;
    },
    windows,
    has: (s: string) => prints.some((p) => p.text.includes(s)),
    /** A frame: the menu's run with `buttons`, then its draw (`quest`: the quest's menu's). */
    frame(buttons = 0, quest = 0) {
      prints = [];
      fills = 0;
      windows.length = 0;
      cpu.call(calls[quest]!, [HUD, buttons]);
      cpu.call(calls[2 + quest]!, [HUD]);
      return page;
    },
    /** Opens our row. */
    open(quest = 0) {
      cpu.setU8(OPEN, 1);
      cpu.setU8(ROW, 3);
      return page.frame(0, quest);
    },
    /** Goes to an item's page: right to its category, down to it. */
    to(id: number) {
      for (let c = 0; c < 23; c++) {
        const [size, place] = placeOf(c, id);
        if (place >= 0) {
          const up = size - place;
          for (let k = 0; k < Math.min(place, up); k++) page.frame(place <= up ? B.down : B.up);
          assert.ok(page.has(`Item ${id}`));
          return page;
        }
        page.frame(B.right);
      }
      return assert.fail(`no category has item ${id}`);
    },
    /** Turns to the tab called `name`. */
    tab(name: string) {
      for (let k = 0; k < 8; k++) {
        const at = prints.find((p) => p.text === name && p.colour === (sprites ? 5 : 13));
        if (at) return page;
        page.frame(B.r);
      }
      return assert.fail(`no ${name} tab`);
    },
  };
  return page;
}

const table = itemListTable();
const CATEGORIES = Array.from({ length: table.readUInt16LE(2) }, (_, k) => {
  const at = 20 + k * 20;
  return Array.from({ length: table.readUInt16LE(at + 2) }, (_, r) => [
    table.readUInt16LE(at + 4 + r * 4),
    table.readUInt16LE(at + 6 + r * 4),
  ]) as [number, number][];
});
/** A category's size, and where in it an item is (-1 for not). */
function placeOf(category: number, id: number): [number, number] {
  let size = 0;
  let place = -1;
  for (const [from, to] of CATEGORIES[category]!) {
    if (id >= from && id <= to) place = size + id - from;
    size += to - from + 1;
  }
  return [size, place];
}

const POTION = 7;
const HERB = 163;
const MACHALITE = 204;
const ARMOR_SPHERE_PLUS = 224; // on every tab

test("Reference's list has our row, named, and its help", () => {
  const g = book();
  const T = 0x08b00000;
  g.cpu.write(T, Buffer.from([20, 0, 30, 0, 12, 14, 0, 0, 10, 0, 3, 0]));
  g.cpu.setU32(T + 12, T + 32);
  [0x111, 0x222, 0x333, 0x444].forEach((id, k) => g.cpu.setU16(T + 32 + k * 2, id));
  g.cpu.call(g.calls[4]!, [HUD, T, 0, 3]);
  assert.deepEqual(g.game.rows, [4]);
  assert.deepEqual(g.game.names, [[0x111, 0x222, 0x333, 0xffff]]);
  assert.deepEqual(
    g.prints.map((p) => [p.text, p.x, p.y]),
    [["Item List", 28, 30 + 10 + 3 * 16]],
  );
  assert.equal(g.cpu.u16(T + 10), 3, "the game's own template is as it was");

  // The cursor on our row: our help, and none of the game's.
  g.cpu.setU8(ROW, 3);
  g.cpu.setU16(HELP, 0x55);
  g.frame(B.down);
  assert.equal(g.cpu.u16(HELP), 0xffff);
  assert.deepEqual(g.game.buttons, [B.down]);
  assert.deepEqual(g.windows, ["Every item, and where to find it."]);
  // On another: neither.
  g.cpu.setU8(ROW, 1);
  g.frame();
  assert.deepEqual(g.windows, []);
});

test("the game's own rows, open, are left to it", () => {
  const g = book();
  g.cpu.setU8(OPEN, 1);
  g.cpu.setU8(ROW, 1);
  g.frame(B.cross);
  assert.deepEqual(g.game.buttons, [B.cross]);
  assert.equal(g.game.draws, 1);
  assert.equal(g.prints.length, 0);
});

test("an item's page: where it comes from, in the village as in a quest", () => {
  for (const quest of [0, 1]) {
    const g = book().open(quest);
    assert.ok(g.has("Item List"));
    assert.ok(g.has("Consumables"));
    assert.ok(g.has("Item 7"), "the first category's first item");
    assert.ok(g.has("About item 7"));
    g.to(MACHALITE);
    assert.ok(g.has("Ores & Shells"));
    g.tab("Monsters");
    assert.ok(g.has("Low Rank"));
    assert.ok(g.texts.some((t) => /^Basarios +Capture +59%/.test(t)));
    g.tab("Gather");
    assert.ok(g.texts.some((t) => /^ {2}Mining +[\d,]+.*points?, \d+-\d+ each +\d+%/.test(t)));
  }
});

test("the header has the item's values and how many the hunter has", () => {
  const g = book();
  const item = EXTERNS.rf_items_values + POTION * 24;
  g.cpu.setU8(item + 2, 2);
  g.cpu.setU8(item + 3, 10);
  g.cpu.setU32(item + 12, 66);
  g.cpu.setU32(SAVE + 0x3428, POTION | (99 << 16));
  g.cpu.setU32(SAVE + 0x3428 + 999 * 4, POTION | (5 << 16));
  g.cpu.setU32(SAVE + 0x3428 + 4, HERB | (50 << 16));
  g.cpu.setU32(SAVE + 0x43c8 + 23 * 4, POTION | (3 << 16));
  g.open();
  assert.ok(g.has("Carry 10   66z   Owned 107"));
  assert.ok(g.has("Rare 3"));
  g.cpu.setU8(EXTERNS.rf_items_values + (POTION + 1) * 24 + 3, 255);
  g.frame(B.down);
  assert.ok(g.texts.includes("Owned 0"), "no carry limit and no price: neither is said");
});

test("in a quest the pouch counted is the quest's, not the save's as it was at departure", () => {
  const stack = (n: number) => POTION | (n << 16);
  for (const [slots, quest, owned] of [
    [undefined, false, 13],
    [undefined, true, 15],
    [24, false, 13],
    [24, true, 17],
    [32, false, 14],
    [32, true, 18],
  ] as const) {
    const g = book({ slots });
    g.cpu.setU32(SAVE + 0x3428, stack(10));
    g.cpu.setU32(SAVE + 0x43c8, stack(3));
    g.cpu.setU32(SAVE + 0x6aea6, stack(5));
    g.cpu.setU32(LIVE, stack(7));
    g.cpu.setU32(LIVE + 24 * 4, stack(1));
    if (quest) g.cpu.write(GAME_TASK + 0x20, Buffer.from("game_task"));
    g.open(quest ? 1 : 0);
    assert.ok(g.has(`Owned ${owned}`), `${slots} slots, ${quest ? "in a quest" : "in town"}`);
  }
});

test("what an item makes comes from the game's recipes, but not what the disc doesn't have", () => {
  const g = book({ dummy: "Melee 41" });
  const create = (at: number, k: number, kind: number, id: number, n: number) => {
    const e = at + k * 26;
    g.cpu.setU8(e, kind);
    g.cpu.setU16(e + 2, id);
    g.cpu.setU16(e + 4 + 4, MACHALITE);
    g.cpu.setU16(e + 4 + 6, n);
  };
  create(EXTERNS.rf_items_armor, 5, 1, 12, 4);
  create(EXTERNS.rf_items_weapons, 3, 5, 40, 2);
  create(EXTERNS.rf_items_weapons, 4, 5, 41, 2);
  create(EXTERNS.rf_items_weapons, 511, 6, 9, 13);
  create(EXTERNS.rf_items_jewels, 191, 0, 950, 1);
  // A bow's, a bowgun's (which the game never reads: anything may be there) and one of no known model.
  for (const [id, model] of [
    [7, 20],
    [8, 21],
    [10, 553],
  ] as const) {
    g.cpu.setU16(EXTERNS.rf_items_ranged_upgrades + id * 28, MACHALITE);
    g.cpu.setU16(EXTERNS.rf_items_ranged_upgrades + id * 28 + 2, 6);
    g.cpu.setU16(EXTERNS.rf_items_ranged_values + id * 28, model);
  }
  g.cpu.setU8(EXTERNS.rf_items_model_type + 20, 10);
  g.cpu.setU8(EXTERNS.rf_items_model_type + 21, 5);
  g.cpu.setU8(EXTERNS.rf_items_model_type + 553, 10);
  g.open().to(MACHALITE).tab("Uses");
  const rows = g.texts.filter((t) =>
    /^(Forge|Upgrade|Decorations|\s+(Melee|Ranged|Head|Item) \d+ +x)/.test(t),
  );
  const once = [
    ...new Set(
      rows.map((t) =>
        t
          .replace(/~C\d\d/g, "")
          .trim()
          .replace(/ +/g, " "),
      ),
    ),
  ];
  assert.deepEqual(once, [
    "Forge weapons",
    "Melee 40 x2",
    "Ranged 9 x13",
    "Upgrade to",
    "Ranged 7 x6",
    "Forge armor",
    "Head 12 x4",
    "Decorations",
    "Item 950 x1",
  ]);
  // The decoration's is an item: its page opens, and back returns to its row.
  g.frame(B.cross);
  for (let k = 0; k < 6; k++) g.frame(B.down);
  assert.ok(g.has("See item"));
  g.frame(B.cross);
  assert.ok(g.has("About item 950"));
  g.frame(B.circle);
  assert.ok(g.has(`About item ${MACHALITE}`));
  assert.ok(g.has("See item"));
});

test("Combo's rows lead to either item, and back retraces them, then leaves the book", () => {
  const g = book().open().to(POTION).tab("Combo");
  assert.ok(g.has("Look up"));
  g.frame(B.cross);
  const about = () => g.texts.find((t) => t.startsWith("About item"))!;
  assert.equal(about(), "About item 7");
  const visited = [about()];
  g.frame(B.right).frame(B.cross);
  visited.push(about());
  assert.notEqual(visited[1], visited[0], "the right one's page");
  g.frame(B.circle);
  assert.equal(about(), visited[0]);
  g.frame(B.left).frame(B.cross);
  assert.notEqual(about(), visited[0]);
  assert.notEqual(about(), visited[1], "the left one's is another");
  g.frame(B.circle);
  assert.equal(about(), visited[0]);
  // None of these were the game's.
  assert.ok(g.game.buttons.every((b) => b === 0));
  g.frame(B.circle);
  assert.ok(g.has("Look up"), "back to the list");
  g.frame(B.circle);
  assert.equal(g.game.buttons.at(-1), B.circle, "and then the game's to close");
});

test("the trail back is only so long, and drops the oldest", () => {
  const g = book().open().to(POTION).tab("Combo");
  g.frame(B.cross);
  // Potion and its ingredient in turn, past the sixteen it keeps.
  let steps = 0;
  for (let k = 0; k < 20; k++) {
    const before = g.texts.find((t) => t.startsWith("About item"));
    g.frame(B.cross);
    if (g.texts.find((t) => t.startsWith("About item")) !== before) steps++;
  }
  let back = 0;
  while (!g.has("Look up") && back < 40) {
    g.frame(B.circle);
    back++;
  }
  assert.ok(back <= 17, `${back} times back after ${steps} steps`);
});

test("START is the game's, and the book starts afresh the next time", () => {
  const g = book().open();
  g.frame(B.cross);
  g.frame(B.start);
  assert.equal(g.game.buttons.at(-1), B.start);
  g.cpu.setU8(OPEN, 0);
  g.frame();
  g.open();
  assert.ok(g.has("Look up"), "in the list, not the rows");
});

test("left and right go a screenful through long lists", () => {
  const g = book().open().to(MACHALITE).tab("Gather");
  const shown = () =>
    Number(/^(\d+)-\d+\/\d+$/.exec(g.texts.find((t) => /^\d+-\d+\/\d+$/.test(t))!)![1]);
  g.frame(B.cross);
  assert.equal(shown(), 1);
  const total = () => Number(g.texts.find((t) => /^\d+-\d+\/\d+$/.test(t))!.split("/")[1]);
  assert.ok(total() > 11, "enough to scroll");
  g.frame(B.right);
  assert.ok(shown() > 1);
  g.frame(B.left);
  assert.ok(shown() <= 2);
});

test("eight tabs: those that fit round the open one, never past the page", () => {
  const g = book();
  g.cpu.setU16(EXTERNS.rf_items_melee_upgrades, ARMOR_SPHERE_PLUS);
  g.cpu.setU16(EXTERNS.rf_items_melee_upgrades + 2, 1);
  g.open().to(ARMOR_SPHERE_PLUS);
  const names = ["Monsters", "Quests", "Gather", "Shops", "Gifts", "Trades", "Combo", "Uses"];
  for (let k = 0; k < 8; k++) {
    g.tab(names[k]!);
    const tabs = g.prints.filter((p) => names.includes(p.text) && p.colour !== 1);
    assert.ok(tabs.length >= 5, `${tabs.length} tabs`);
    tabs.forEach((t, j) => {
      const end = t.x + t.text.length * 6;
      assert.ok(t.x >= 170 + 22 && end <= 170 + 300 - 22, `${t.text} at ${t.x}`);
      if (tabs[j + 1]) assert.ok(tabs[j + 1]!.x >= end + 6, `${t.text} runs into the next`);
    });
  }
});

test("a description is wrapped to the page, its colour codes left out", () => {
  const g = book({
    about: "An odd\nherb with ~C02a pleasant~C00 smell that is good\nfor combining.",
  });
  g.open();
  assert.ok(g.texts.includes("An odd herb with a pleasant smell that"));
  assert.ok(g.texts.includes("is good for combining."));
});

test("every item's page keeps to the printer's 128 runs and the frame's fills, inside the page", () => {
  for (const sprites of [true, false]) {
    const g = book({ sprites }).open();
    let items = 0;
    let most = 0;
    // Without the sprites it's the same but for the look: a category will do.
    for (const [c, ranges] of CATEGORIES.entries()) {
      if (!sprites && c !== 4) {
        g.frame(B.right);
        continue;
      }
      const size = ranges.reduce((n, [from, to]) => n + to - from + 1, 0);
      for (let k = 0; k < size; k++, items++) {
        const tabs = new Set<string>();
        for (let t = 0; t < 8; t++) {
          const runs = g.prints.reduce((n, p) => n + 1 + (p.text.match(/~C/g)?.length ?? 0), 0);
          most = Math.max(most, runs);
          assert.ok(runs <= 128, `${runs} runs`);
          assert.ok(g.fills < 2500, `${g.fills} fills`);
          for (const p of g.prints) {
            const width = p.text.replace(/~[CB]\d\d/g, "").length * 6;
            assert.ok(p.x + width <= 480, `"${p.text}" at ${p.x}`);
          }
          const open = g.prints.find(
            (p) => p.colour === (sprites ? 5 : 13) && p.y < 24 && p.x > 170 && !/^~/.test(p.text),
          )?.text;
          if (!open || tabs.has(open)) break;
          tabs.add(open);
          g.frame(B.r);
        }
        g.frame(B.down);
      }
      g.frame(B.right);
    }
    assert.ok(items > (sprites ? 1100 : 20), `${items} items`);
    assert.ok(most > 40);
  }
});

test("an item's lines are read from the disc as its page opens, a block at a time", () => {
  const b = book().open();
  assert.equal(b.disc.reads.length, 1);
  for (let k = 0; k < 10; k++) b.frame();
  assert.equal(b.disc.reads.length, 1, "not each frame");
  b.frame(B.down);
  assert.equal(b.disc.reads.length, 1, "nor for the next item of the same block");
  b.to(700);
  assert.ok(b.disc.reads.every(({ bytes }) => bytes <= DISC_PAGE_BYTES));
});

test("lines that can't be read leave the page saying so, and are read later", () => {
  for (const [what, fail, mend] of [
    ["no disc", { opens: false }, { opens: true }],
    ["cut short", { short: 1 }, { short: 0 }],
  ] as const) {
    const b = book();
    Object.assign(b.disc, fail);
    b.open();
    assert.ok(b.has("Can't read this page"), what);
    assert.ok(!b.has("Nothing gives it"), what);
    b.frame(B.cross);
    b.frame(B.r);
    assert.ok(b.has("Can't read this page"), `${what}: with buttons pressed too`);
    Object.assign(b.disc, mend);
    for (let k = 0; k < 32; k++) b.frame();
    assert.ok(!b.has("Can't read this page"), `${what}: then it's there`);
    const good = book().open();
    assert.deepEqual(b.texts, good.texts, what);
  }
});

test("an item whose lines can't be read still has its own count", () => {
  const b = book();
  b.cpu.setU32(SAVE + 0x3428, POTION | (99 << 16));
  b.open().to(POTION);
  assert.ok(b.has("Owned 99"));
  b.disc.opens = false;
  for (let k = 0; k < 40 && !b.has("Can't read this page"); k++) b.frame(B.right);
  assert.ok(b.has("Can't read this page"));
  assert.ok(b.has("Owned 0") && !b.has("Owned 99"));
});

test("back to an item whose lines can't be read yet keeps its row and side until they are", () => {
  const b = book().open().to(POTION).tab("Combo");
  const about = () => b.texts.find((t) => t.startsWith("About item"));
  // Its second row's right one: another item than the first row's, or the left one.
  b.frame(B.cross).frame(B.down).frame(B.right).frame(B.cross);
  assert.equal(about(), "About item 161");
  // On from there until the lines are another block's.
  const reads = b.disc.reads.length;
  let steps = 1;
  for (; b.disc.reads.length === reads && steps < 16; steps++) b.frame(B.cross);
  assert.ok(b.disc.reads.length > reads, "another block's");
  b.disc.opens = false;
  for (let k = 0; k < steps; k++) b.frame(B.circle);
  assert.equal(about(), "About item 7");
  assert.ok(b.has("Can't read this page"));
  b.disc.opens = true;
  for (let k = 0; k < 32; k++) b.frame();
  assert.ok(!b.has("Can't read this page"));
  b.frame(B.cross);
  assert.equal(about(), "About item 161");
});

test("another build's lines aren't shown", () => {
  const b = book();
  b.disc.file.fill(0x5a, b.disc.file.length - itemListLines().length);
  b.open();
  for (let k = 0; k < 70; k++) b.frame();
  assert.ok(b.has("Can't read this page"));
  assert.equal(b.disc.reads.length, 3, "tried again now and then");
});
