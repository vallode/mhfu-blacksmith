import assert from "node:assert/strict";
import { test } from "node:test";
import { findShops } from "mhfu-extract/src/shops/shops.js";
import { PatchableImage } from "../src/disc/image.js";
import { loadGame } from "../src/game/load.js";
import { HOOK, findHookSites } from "../src/patches/game-hooks.js";
import {
  peddlerStock,
  peddlerStockObjects,
  preparePeddlerStock,
} from "../src/patches/peddler-stock.js";
import { BUTTON, HUD, SAVE, bootBlob } from "./game.js";
import { openDisc, realDisc, type Region } from "./real-discs.js";

/** EU's addresses. */
const GAME = {
  list: 0x09a802c0,
  half: 0x09a7fcd8,
  pick: 0x09a7eb70,
  draw: 0x09a81120,
  rows: 0x09a7ef38,
  input: 0x0884fb6c,
};
const LISTS = 0x09b06fd0;
const STOCK = 0x44bd;
const EXTERNS = {
  rf_peddler_list: GAME.list,
  rf_peddler_half: GAME.half,
  rf_peddler_pick: GAME.pick,
  rf_peddler_draw: GAME.draw,
  rf_peddler_rows: GAME.rows,
  rf_peddler_input: GAME.input,
  rf_peddler_lists: LISTS,
  rf_peddler_hud: 0x089cbbec,
  rf_peddler_stock_at: STOCK,
};
const PRINTER_AT = 0x08a631a8;
const PRINTER = 0x09b22000;
const PRINT = 0x08891474;
const ROWS = 0x09b23000;
const SHOP = 0x09b20000;
const NPC = 0x09b21000;
const SOUND = 0x08883988;
const SOUND_OBJECT = 0x08a62d8c;
const S2 = 18;
const SELECT = 1;
const { up: UP, down: DOWN, cross: CROSS, circle: CIRCLE } = BUTTON;
const STAYS = 2;
const BACK = 3;

const [HERB, POTION, WORM, YAMBUG, FANG, BONE] = [163, 7, 137, 247, 298, 281];
/** Her five stocks: Potion is only in the first, Worm only in the fourth. */
const STOCKS = [
  [POTION, HERB],
  [HERB, BONE],
  [BONE, FANG],
  [HERB, WORM, YAMBUG],
  [FANG, HERB],
];

function shop(options: { today?: number; bonus?: number; stocks?: number[][] } = {}) {
  const { today = 1, bonus = 1, stocks = STOCKS } = options;
  const targets = [GAME.list, GAME.pick, GAME.draw, GAME.half];
  const g = bootBlob({
    objects: peddlerStockObjects(),
    externs: {
      ...EXTERNS,
      rf_peddler_bonus: bonus,
      rf_window: 0x0882fc50,
      rf_printer: PRINTER_AT,
      rf_print: PRINT,
      rf_box: 0x08830000,
      rf_sound: SOUND,
      rf_sound_object: SOUND_OBJECT,
    },
    hooks: {
      originals: [{ hook: HOOK.pad, target: 0x0890e120 }],
      calls: targets.map((target, k) => ({ call: 0x09a80000 + k * 0x100, target })),
    },
  });
  const { cpu } = g;
  const callOf = (target: number) => g.hooks!.calls[targets.indexOf(target)]!;
  stocks.forEach((items, k) => {
    const at = 0x09b10000 + k * 0x1000;
    cpu.setU32(LISTS + k * 4, at);
    [...items, 0xffff].forEach((v, i) => cpu.setU16(at + i * 2, v));
  });
  cpu.setU32(SHOP + 4, NPC);
  cpu.setU8(NPC + 0x480, 4);
  cpu.setU8(SHOP + 0x21, 6);
  cpu.setU8(SAVE + STOCK, today);
  cpu.setU32(EXTERNS.rf_peddler_hud, HUD);
  cpu.setU32(PRINTER_AT, PRINTER);
  cpu.setU32(SHOP + 0x10, ROWS);

  let buttons = 0;
  let list = 0;
  let result = STAYS;
  let picks = 0;
  const rows: number[][] = [];
  const read = () => {
    const out: number[] = [];
    for (let at = list; cpu.u16(at) !== 0xffff; at += 2) out.push(cpu.u16(at));
    return out;
  };
  cpu.native.set(GAME.input, () => buttons);
  cpu.native.set(GAME.list, () => 0x1234);
  cpu.native.set(GAME.half, () => 0x55);
  cpu.native.set(GAME.draw, () => 0);
  cpu.native.set(SOUND, () => 0);
  cpu.native.set(GAME.pick, () => (picks++, result));
  cpu.native.set(GAME.rows, () => {
    assert.equal(cpu.reg[4]! >>> 0, SHOP);
    return (rows.push(read()), 0);
  });
  const labels: string[] = [];
  const lists: { cursor: number; names: string[]; bottom: number }[] = [];
  cpu.native.set(0x0882fc50, () => (labels.push(cpu.string(cpu.reg[6]! >>> 0)), 0));
  cpu.native.set(0x08830000, () => {
    const l = cpu.reg[5]! >>> 0;
    const names = cpu.u32(l + 0x14);
    lists.push({
      cursor: cpu.reg[7]!,
      names: Array.from({ length: cpu.u16(l + 0x12) }, (_, k) =>
        cpu.string(cpu.u32(names + k * 4)),
      ),
      bottom: cpu.u16(l + 2) + cpu.u16(l + 6),
    });
    return 0;
  });
  const tags: number[][] = [];
  cpu.native.set(PRINT, () => {
    assert.equal(cpu.string(cpu.reg[8]! >>> 0), "-50%");
    return (tags.push([cpu.reg[5]!, cpu.reg[6]!, cpu.u8(PRINTER + 0x12e)]), 0);
  });
  /** The rows the game made: every item of the list, on `page`. */
  const lay = (items: number[], page = 0) => {
    items.forEach((item, k) => cpu.setU16(ROWS + k * 16 + 12, item));
    cpu.setU32(SHOP + 0x48, items.length);
    cpu.setU16(SHOP + 0x32, page);
  };
  g.init();
  const open = () => {
    list = cpu.call(callOf(GAME.list), []) >>> 0;
    return read();
  };
  const frame = (pressed = 0, gives = STAYS) => {
    buttons = pressed;
    result = gives;
    const before = picks;
    const got = cpu.call(callOf(GAME.pick), [SHOP]);
    labels.length = lists.length = tags.length = 0;
    cpu.call(callOf(GAME.draw), [SHOP]);
    return { got, game: picks > before, label: labels.at(-1), list: lists.at(-1) };
  };
  const half = (item: number) => {
    cpu.reg[S2] = item;
    return cpu.call(callOf(GAME.half), [SHOP]) >>> 0;
  };
  const choose = (kind: string) => {
    const { list: shown } = frame(SELECT);
    const steps = shown!.names.findIndex((n) => n.includes(kind)) - shown!.cursor;
    for (let k = 0; k < Math.abs(steps); k++) frame(steps > 0 ? DOWN : UP);
    return frame(CROSS);
  };
  return { cpu, open, frame, half, choose, rows, read, lay, tags };
}

test("she sells all five stocks, today's first and each item once", () => {
  assert.deepEqual(shop({ today: 1 }).open(), [HERB, BONE, POTION, FANG, WORM, YAMBUG]);
  assert.deepEqual(shop({ today: 3 }).open(), [HERB, WORM, YAMBUG, POTION, BONE, FANG]);
  assert.deepEqual(
    shop({ today: 9 }).open()[1],
    BONE,
    "past the fifth is the second, as on the disc",
  );
});

test("the first stock is left out only while it isn't unlocked, downloaded or hers today", () => {
  assert.ok(!shop({ bonus: 0 }).open().includes(POTION));
  assert.ok(shop({ bonus: 0, today: 0 }).open().includes(POTION));
  const downloaded = shop({ bonus: 0 });
  downloaded.cpu.setU32(SAVE + 0x6adf8, 0x1000);
  assert.ok(downloaded.open().includes(POTION));
});

test("half price is for today's items, on her two sale days alone", () => {
  for (let today = 0; today < 5; today++) {
    const s = shop({ today });
    s.open();
    for (const item of [HERB, POTION, WORM, YAMBUG, FANG, BONE]) {
      const sale = today >= 3 && STOCKS[today]!.includes(item);
      assert.equal(s.half(item), sale ? 1 : 0, `item ${item} with stock ${today + 1}`);
    }
  }
});

test("what's half price says so by its price, on the page that shows", () => {
  const s = shop({ today: 3 });
  s.lay(s.open()); // Herb, Worm and Yambug are today's
  s.cpu.setU8(PRINTER + 0x12e, 9);
  s.frame();
  assert.deepEqual(s.tags, [
    [396, 48, 5],
    [396, 64, 5],
    [396, 80, 5],
  ]);
  assert.equal(s.cpu.u8(PRINTER + 0x12e), 9, "the printer's colour is put back");
  s.lay([...Array<number>(8).fill(HERB), BONE, WORM], 1);
  s.frame();
  assert.deepEqual(s.tags, [[396, 64, 5]], "none past the last row");
  s.cpu.setU32(ROWS + 9 * 16, 9999);
  s.frame();
  assert.deepEqual(s.tags, [[396, 64, 5]], "four digits fit");
  s.cpu.setU32(ROWS + 9 * 16, 18000);
  s.frame();
  assert.deepEqual(s.tags, [[389, 64, 5]], "a fifth digit moves it left (randomfu's stocks)");
  s.cpu.setU8(SHOP + 0x24, 1);
  s.frame();
  assert.deepEqual(s.tags, [], "Sell has none");
  const ordinary = shop({ today: 1 });
  ordinary.lay(ordinary.open());
  ordinary.frame();
  assert.deepEqual(ordinary.tags, []);
});

test("SELECT's list has the kinds she sells, and one shows its items from the first", () => {
  const s = shop({ today: 3 });
  s.open();
  assert.equal(s.frame().label, "~B07 Show");
  const opened = s.frame(SELECT);
  assert.deepEqual([opened.got, opened.game, opened.label], [STAYS, false, undefined]);
  assert.equal(opened.list!.cursor, 0);
  assert.deepEqual(opened.list!.names, [
    "~C05All~C00",
    "Consumables",
    "Plants",
    "Fish & Bugs",
    "Monster Parts",
  ]);
  s.frame(CIRCLE);
  s.cpu.setU16(SHOP + 0x32, 2);
  s.cpu.setU16(SHOP + 0x3c, 5);
  s.cpu.setU32(SHOP + 0x40, 21);
  const picked = s.choose("Monster Parts");
  assert.equal(picked.label, "~B07 Monster Parts");
  assert.equal(picked.got, STAYS);
  assert.deepEqual(s.rows, [[BONE, FANG]]);
  assert.deepEqual(
    [s.cpu.u16(SHOP + 0x32), s.cpu.u16(SHOP + 0x3c), s.cpu.u32(SHOP + 0x40)],
    [0, 0, 0],
  );
  assert.equal(s.frame(CROSS, 0).got, 0, "choosing an item is the game's");
  assert.deepEqual(s.read(), [BONE, FANG], "and the filter stays after it");
  assert.equal(s.frame(SELECT).list!.cursor, 4, "the list opens on the kind that shows");
  s.frame(CIRCLE);
  s.choose("All");
  assert.equal(s.read().length, 6);
});

test("a list of every kind stays on the screen", () => {
  const every = [POTION, 57, 93, HERB, 197, WORM, FANG, 944, 884, 850];
  const s = shop({ stocks: STOCKS.map(() => every) });
  s.open();
  const { names, bottom } = s.frame(SELECT).list!;
  assert.equal(names.length, 11);
  assert.ok(bottom <= 272, `ends at ${bottom}`);
});

test("the list wraps, and back closes it without leaving the shop", () => {
  const s = shop();
  s.open();
  s.frame(SELECT);
  assert.equal(s.frame(UP).list!.cursor, 4);
  assert.equal(s.frame(DOWN).list!.cursor, 0);
  const back = s.frame(CIRCLE);
  assert.deepEqual([back.got, back.game, back.list, s.rows.length], [STAYS, false, undefined, 0]);
});

test("leaving Buy, or the shop, shows everything the next time", () => {
  const s = shop();
  s.open();
  s.choose("Plants");
  assert.deepEqual(s.read(), [HERB]);
  assert.equal(s.frame(CIRCLE, BACK).got, BACK);
  assert.equal(s.read().length, 6);
  s.choose("Plants");
  assert.equal(s.open().length, 6);
});

test("Sell and the other shops are the game's", () => {
  const s = shop({ today: 3 });
  s.open();
  s.cpu.setU8(SHOP + 0x24, 1);
  assert.deepEqual((({ game, label, list }) => ({ game, label, list }))(s.frame(SELECT)), {
    game: true,
    label: undefined,
    list: undefined,
  });
  s.cpu.setU8(SHOP + 0x24, 0);
  s.cpu.setU8(NPC + 0x480, 1);
  assert.equal(s.frame(SELECT).game, true);
  assert.equal(s.half(WORM), 0x55);
});

test("Info and the amount keep the filter's label off", () => {
  const s = shop();
  s.open();
  s.cpu.setU8(SHOP + 0x22, 1);
  assert.equal(s.frame().label, undefined);
  s.cpu.setU8(SHOP + 0x22, 0);
  s.cpu.setU8(SHOP + 0x21, 7);
  assert.equal(s.frame().label, undefined);
});

test("a stock too long for the list stops at its end", () => {
  const long = Array.from({ length: 150 }, (_, k) => k + 300);
  const s = shop({ stocks: STOCKS.map((_, k) => long.map((v) => v + k * 150)) });
  assert.equal(s.open().length, 400);
});

for (const region of ["EU", "US", "JP", "FUC"] satisfies Region[]) {
  const disc = realDisc(region);
  test(`${region}: her shop is found on the disc`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const { lobbyTask } = game;
    const found = preparePeddlerStock(lobbyTask);
    if (typeof found === "string") assert.fail(found);
    assert.equal(new Set(found.calls.map(({ call }) => call)).size, 5);
    const { reader, loadBase } = game.gameTask.ovl;
    const sites = findHookSites(game.eboot, reader.buf, loadBase);
    if (typeof sites === "string") assert.fail(sites);
    for (const bonuses of [false, true]) {
      const settings = { "village.downloadBonuses": bonuses };
      const made = await peddlerStock.prepare({ game, settings, sites } as never);
      if (!made || typeof made === "string") assert.fail(String(made));
      assert.ok(made.externs!.rf_sound && made.externs!.rf_sound_object, "its sounds");
      const unlocked = bonuses || region === "FUC";
      assert.equal(made.externs!.rf_peddler_bonus, unlocked ? 1 : 0, `bonuses ${bonuses}`);
    }
    const { ovl } = lobbyTask;
    const shops = findShops(ovl);
    const hers = shops.tables.find((t) => t.name === "Peddler")!;
    assert.equal(found.externs.rf_peddler_lists, hers.at + ovl.loadBase);
    const items = hers.lists.slice(0, 5).map((l) => shops.lists.get(l)!.items);
    assert.deepEqual([items.flat().length, new Set(items.flat()).size], [169, 76]);
    if (region !== "EU") return;
    assert.deepEqual(found.externs, EXTERNS);
    assert.deepEqual(
      found.calls.map(({ call }) => call),
      [0x09a7fca0, 0x09a7e890, 0x09a80674, 0x09a7f054, 0x09a8001c],
    );
  });
}
