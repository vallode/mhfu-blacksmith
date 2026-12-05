import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOvl } from "mhfu-extract/src/container/ovl.js";
import { RUNTIME_OBJECTS } from "../src/blob/runtime-object.js";
import { decodeObjects, linkBlob } from "../src/blob/link.js";
import { materialTier, merchantStock, type Drop } from "../src/game/merchant-stock.js";
import { assembleHooks } from "../src/patches/game-hooks.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import {
  encodeStock,
  merchantGearObjects,
  prepareMerchantGear,
  weaponRoutes,
} from "../src/patches/merchant-gear.js";
import { jalTo } from "../src/patches/mips.js";
import { Cpu } from "./mips-cpu.js";

const drop = (emId: number, itemId: number, band: Drop["band"] = "low", chance = 20): Drop => ({
  emId,
  itemId,
  band,
  chance,
});
const [KUTKU, RATHALOS, BASARIOS, VELOCIPREY] = [6, 11, 22, 16];
const nothing = { low: new Set<number>(), high: new Set<number>() };
const tier = (drops: Drop[], rank: "low" | "high", gathered = nothing) =>
  materialTier(1, drops, gathered, rank);

test("merchant gear: a material's tier is its easiest dropper's", () => {
  assert.equal(tier([], "low"), 0, "gathered");
  assert.equal(tier([drop(KUTKU, 1)], "low"), 2);
  assert.equal(tier([drop(BASARIOS, 1), drop(KUTKU, 1)], "low"), 2);
  assert.equal(tier([drop(RATHALOS, 1), drop(VELOCIPREY, 1)], "low"), 0);
  assert.equal(tier([drop(RATHALOS, 1)], "low"), null);
  assert.equal(tier([drop(KUTKU, 1, "high")], "low"), null);
  assert.equal(tier([drop(KUTKU, 1, "high")], "high"), 2);
  assert.equal(tier([drop(KUTKU, 1, "g")], "high"), null);
  assert.equal(tier([drop(KUTKU, 1, "low", 2)], "low"), null, "too rare");
  // An ore monsters also drop is still an ore.
  const low = { low: new Set([1]), high: new Set<number>() };
  const high = { low: new Set<number>(), high: new Set([1]) };
  for (const drops of [[drop(KUTKU, 1)], [drop(RATHALOS, 1)], [drop(KUTKU, 1, "high")]]) {
    assert.equal(tier(drops, "low", low), 0);
    assert.equal(tier(drops, "high", low), 0);
    assert.equal(tier(drops, "high", high), 0);
  }
  assert.equal(tier([drop(RATHALOS, 1)], "low", high), null, "only High Rank's points");
});

test("merchant gear: gates by rarity and the hardest material; tickets and G Rank stay off", () => {
  const drops = [drop(KUTKU, 10), drop(BASARIOS, 11), drop(KUTKU, 12, "high"), drop(RATHALOS, 13)];
  const piece = (id: number, rarity: number, ...routes: number[][]) => ({
    category: 1,
    id,
    rarity,
    routes,
  });
  const stock = merchantStock(
    [
      piece(1, 3, [10]),
      piece(2, 1, [99]),
      piece(3, 4, [99]),
      piece(4, 2, [10, 11]),
      piece(5, 6, [12]),
      piece(6, 8, [99]),
      piece(7, 3, [13]),
      piece(8, 3, [13], [10]),
      piece(9, 2, [50]),
      piece(10, 9, [99]),
      piece(11, 5, [99]),
    ],
    drops,
    nothing,
    (id) => id === 50,
  );
  assert.deepEqual(
    stock.map((s) => [s.id, s.gate]),
    [
      [2, 0],
      [1, 2],
      [8, 2],
      [3, 3],
      [4, 4],
      [5, 5],
      [6, 6],
    ],
  );
});

test("merchant gear: a weapon's routes run through what it improves from", () => {
  const entry = (index: number, itemId: number, ...upgradeTargets: number[]) => ({
    index,
    craft: itemId ? [{ itemId, quantity: 1 }] : [],
    upgradeTargets,
  });
  const routes = weaponRoutes(new Map([[1, [[100]]]]), [
    entry(0, 0),
    entry(1, 0, 2),
    entry(2, 200, 3),
    entry(3, 300),
  ]);
  assert.deepEqual(routes(3), [[100, 200, 300]]);
});

const LOBBY = 0x09a5f200;
const SUB = 0x09c19000;
const WEAPONS = LOBBY + 0x100;
const ARMOR = LOBBY + 0x140;
const CALLS = [LOBBY + 0x200, LOBBY + 0x210] as const;
const PRICE_AT = LOBBY + 0x300;
const PRICE = 0x0885cb98;
const STORY = 0x09c19080;
const CLEARED = 0x0884fe80;
const TOWN_AT = 0x09cfb798;
const SAVE_AT = 0x089cc438;
const SAVE = 0x09999c60;
const BLOB = 0x09d65500;
const HOOKS = 0x08901d38;
const LIST = 0x09a40000;

function overlay(base: number, parts: [number, number[]][]) {
  const buf = Buffer.alloc(0x800);
  buf.write("MWo3", 0, "latin1");
  buf.writeUInt32LE(base, 0x08);
  buf.write("a.ovl", 0x20, "latin1");
  for (const [at, words] of parts)
    words.forEach((w, k) => buf.writeUInt32LE(w >>> 0, at - base + k * 4));
  return { index: 0, ovl: parseOvl(buf) };
}

/** The merchant's getters, their calls and the price's read (EU's words, made-up places). */
const lobby = () =>
  overlay(LOBBY, [
    [WEAPONS, [0x27bdfff0, 0xafbf000c, 0x3c0209d0, 0x8c44b798, jalTo(STORY), 0x24050006]],
    [WEAPONS + 24, [0x304300ff, 0x24020001]],
    [ARMOR, [0x27bdfff0, 0xafbf000c, 0xafb00008, 0x00808021, 0x3c0209d0, 0x8c44b798]],
    [ARMOR + 24, [jalTo(STORY), 0x24050006]],
    [CALLS[0], [jalTo(WEAPONS)]],
    [CALLS[1], [jalTo(ARMOR)]],
    [PRICE_AT, [0x93a50025, 0x97a60026, jalTo(PRICE), 0x8c442c54, 0xae820000, 0x2a4304ed]],
  ]);
const sub = () =>
  overlay(SUB, [[SUB + 0x100, [0x3c02089d, 0x8c44c438, jalTo(CLEARED), 0x24052778]]]);

test("merchant gear: the finder takes the getters, the price and the story's checks", () => {
  const found = prepareMerchantGear(lobby(), sub());
  assert.ok(typeof found !== "string", String(found));
  assert.deepEqual(found.externs, {
    rf_merchant_weapons: WEAPONS,
    rf_merchant_armor: ARMOR,
    rf_merchant_price: PRICE,
    rf_merchant_story: STORY,
    rf_merchant_town: TOWN_AT,
    rf_merchant_cleared: CLEARED,
    rf_merchant_save: SAVE_AT,
  });
  assert.deepEqual(
    found.calls.map((c) => [c.call, c.target]),
    [
      [CALLS[0], WEAPONS],
      [CALLS[1], ARMOR],
      [PRICE_AT + 8, PRICE],
    ],
  );
  assert.equal(prepareMerchantGear(sub(), sub()), "this game's weapon merchant doesn't match");
});

test("merchant gear: open stock follows the game's list, at four times the price", () => {
  const found = prepareMerchantGear(lobby(), sub());
  assert.ok(typeof found !== "string");
  const stock = [
    { category: 1, id: 20, gate: 0 },
    { category: 5, id: 30, gate: 0 },
    { category: 2, id: 40, gate: 4 },
    { category: 6, id: 50, gate: 5 },
    { category: 1, id: 60, gate: 6 },
  ];
  const blob = linkBlob(
    [...decodeObjects(RUNTIME_OBJECTS), ...merchantGearObjects()],
    BLOB,
    { ...found.externs, rf_merchant_price_site: FIRST_CALL_SITE + 2 },
    Infinity,
    { rf_merchant_stock: encodeStock(stock) },
  );
  const cpu = new Cpu();
  cpu.write(BLOB, blob.image);
  const hooks = assembleHooks(
    HOOKS,
    BLOB,
    [],
    undefined,
    undefined,
    [],
    found.calls.map(({ call, target }) => ({ call, target })),
  );
  cpu.load(HOOKS, hooks.code);
  const game = { step: 2, cleared: new Set<number>() };
  const vanilla = (category: number, id: number) => () => {
    cpu.setU32(LIST, category | (id << 16));
    cpu.setU32(LIST + 4, 0xffff);
    return LIST;
  };
  cpu.native.set(WEAPONS, vanilla(5, 3));
  cpu.native.set(ARMOR, vanilla(1, 1));
  cpu.native.set(STORY, (c) => (c.reg[5]! >>> 0 <= game.step ? 1 : 0));
  cpu.native.set(CLEARED, (c) => (game.cleared.has(c.reg[5]! >>> 0) ? 1 : 0));
  cpu.native.set(PRICE, () => 1000);
  cpu.setU32(SAVE_AT, SAVE);
  cpu.call(blob.symbols.get("rf_init")!, [0, SAVE, BLOB]);
  const rows = (which: number) => {
    const at = cpu.call(hooks.calls[which]!, [0x09a4c000]) >>> 0;
    const out: [number, number][] = [];
    for (let k = 0; (cpu.u32(at + k * 4) & 0xffff) !== 0xffff; k++) {
      const word = cpu.u32(at + k * 4) >>> 0;
      out.push([word & 0xffff, word >>> 16]);
    }
    return out;
  };
  assert.deepEqual(rows(0), [
    [5, 3],
    [5, 30],
  ]);
  assert.deepEqual(rows(1), [
    [1, 1],
    [1, 20],
  ]);
  game.step = 6;
  game.cleared.add(11201);
  assert.deepEqual(rows(0), [
    [5, 3],
    [5, 30],
  ]);
  assert.deepEqual(rows(1), [
    [1, 1],
    [1, 20],
    [2, 40],
    [1, 60],
  ]);
  game.cleared.add(2120);
  assert.deepEqual(rows(0).at(-1), [6, 50]);
  const price = (category: number, id: number) => cpu.call(hooks.calls[2]!, [SAVE, category, id]);
  assert.equal(price(1, 20), 4000);
  assert.equal(price(1, 1), 1000);
  assert.equal(price(5, 20), 1000);
});
