import assert from "node:assert/strict";
import { test } from "node:test";
import { PatchableImage } from "../src/disc/image.js";
import { FIRST_CALL_SITE } from "../src/patches/game-hooks.js";
import { findSupplyMark, supplyMarkObjects } from "../src/patches/supply-mark.js";
import { loadGame } from "../src/game/load.js";
import { ACCOUNT_ITEM_BIT, FLAGS_FIELD, findItemTable } from "../src/game/item-table.js";
import { bootBlob, HUD } from "./game.js";
import { openDisc, realDisc } from "./real-discs.js";

/** EU's addresses: the list's call and the list, the row's place call and place routine, the fill and the item table. */
const LIST_CALL = 0x088198bc;
const LIST = 0x088198e4;
const PLACE_CALL = 0x08819b4c;
const PLACE = 0x08890dfc;
const FILL = 0x0882d8dc;
const ITEMS = 0x0899d198;
const PRINTER = 0x08b10000;
const SLOT = 0x09b00000;
const FIRST_AID_MED = 864;
const RATION = 865;
const POTION = 7;
const MOUNTAIN_HERBS = 173;
const [WHITE, GREY] = [0, 10];
const [X, Y] = [40, 70];
const YELLOW_TAB = [0xfa, 0xdc, 0x3c];
const CYAN_TAB = [0x40, 0xd8, 0xe8];
const OUTLINE = [1, 1, 1];
/** The item record's supply flag, the game's test as a quest ends. */
const SUPPLY_BIT = 0x04;
/** $s0, $s2 and $ra: the registers the stubbed list keeps, as the game's does. */
const KEPT = [16, 18, 31];

interface Row {
  item: number;
  colour: number;
  /** Placed outside the list's call, as no game code does. */
  alone?: boolean;
}

/** The fills drawn for a pouch row of `item`, in the colour the game gave it, as {hud, x, y, w, h, rgb}. */
function rowFills({ item, colour, alone }: Row) {
  const g = bootBlob({
    objects: supplyMarkObjects(),
    externs: {
      rf_supply_mark_site: FIRST_CALL_SITE,
      rf_supply_mark_place_site: FIRST_CALL_SITE + 1,
      rf_supply_mark_items: ITEMS,
      rf_fill: FILL,
    },
    hooks: {
      calls: [
        { call: LIST_CALL, target: LIST },
        { call: PLACE_CALL, target: PLACE },
      ],
    },
  });
  const { cpu } = g;
  g.init();
  const flags = (item: number) => ITEMS + item * 24 + FLAGS_FIELD;
  cpu.setU8(flags(FIRST_AID_MED), SUPPLY_BIT);
  cpu.setU8(flags(RATION), SUPPLY_BIT | 0x01);
  cpu.setU8(flags(MOUNTAIN_HERBS), ACCOUNT_ITEM_BIT);
  cpu.setU8(flags(POTION), 0x01);
  cpu.setU16(SLOT, item);
  const [listStub, placeStub] = g.hooks!.calls;
  cpu.native.set(PLACE, () => 0);
  const fills: number[][] = [];
  cpu.native.set(FILL, (c) => {
    // fill(hud, x, y, w, h, r, g, b, a): $a0-$a3, then $t0-$t3.
    fills.push([4, 5, 6, 7, 8, 9, 10, 11].map((k) => c.reg[k]!));
    return 0;
  });
  /** The row: its slot in $s0 and colour in $s2, as the list's code has them. */
  const row = () => {
    cpu.reg[16] = SLOT;
    cpu.reg[18] = colour;
    cpu.call(placeStub!, [PRINTER, X, Y]);
  };
  let listed = 0;
  cpu.native.set(LIST, (c) => {
    listed++;
    assert.equal(c.reg[4], HUD);
    const kept = KEPT.map((k) => c.reg[k]!);
    row();
    KEPT.forEach((k, i) => (c.reg[k] = kept[i]!));
    return 0;
  });
  if (alone) row();
  else cpu.call(listStub!, [HUD, SLOT, 0, 0]);
  assert.equal(listed, alone ? 0 : 1);
  assert.deepEqual(
    cpu.calls.filter((c) => c.address === PLACE).map((c) => c.args),
    [[PRINTER, X, Y]],
  );
  return fills;
}

/** The tab's colour, from its fills (all on the list's HUD, left of the name), or none. */
function tabColour(row: Row): number[] | undefined {
  const fills = rowFills(row);
  if (!fills.length) return undefined;
  for (const [hud, x, y] of fills) {
    assert.equal(hud, HUD);
    assert.ok(x! >= X - 8 && x! < X - 1 && y! >= Y + 3 && y! < Y + 10, `${x}, ${y}`);
  }
  const colours = fills.map((f) => f.slice(5, 8)).filter((rgb) => rgb.join() !== OUTLINE.join());
  assert.equal(new Set(colours.map(String)).size, 1);
  return colours[0];
}

test("a supply item's row has a yellow tab", () => {
  assert.deepEqual(tabColour({ item: FIRST_AID_MED, colour: WHITE }), YELLOW_TAB);
  assert.deepEqual(tabColour({ item: RATION, colour: WHITE }), YELLOW_TAB);
});

test("an Account Item's row has a cyan tab", () => {
  assert.deepEqual(tabColour({ item: MOUNTAIN_HERBS, colour: WHITE }), CYAN_TAB);
});

test("other items, empty slots and greyed rows have no tab", () => {
  assert.equal(tabColour({ item: POTION, colour: WHITE }), undefined);
  assert.equal(tabColour({ item: 0, colour: WHITE }), undefined);
  assert.equal(tabColour({ item: FIRST_AID_MED, colour: GREY }), undefined);
  assert.equal(tabColour({ item: MOUNTAIN_HERBS, colour: GREY }), undefined);
});

test("a row placed outside the list's call has no tab: no HUD to draw on", () => {
  assert.equal(tabColour({ item: FIRST_AID_MED, colour: WHITE, alone: true }), undefined);
});

for (const region of ["EU", "US", "JP", "FUC"] as const) {
  const disc = realDisc(region);
  test(`${region}: the pouch list and item table are found`, { skip: disc.skip }, async () => {
    const source = openDisc(disc.path);
    const game = await loadGame(source, new PatchableImage(source).iso);
    const found = findSupplyMark(game.eboot!);
    assert.equal(typeof found, "object", String(found));
    if (typeof found === "string") return;
    if (region === "EU") {
      assert.deepEqual(
        found.calls.map(({ call, target }) => [call, target]),
        [
          [LIST_CALL, LIST],
          [PLACE_CALL, PLACE],
        ],
      );
      assert.equal(found.externs.rf_fill, FILL);
      assert.equal(found.externs.rf_supply_mark_items, ITEMS);
    }
    // The game's flag: supply items have it, a Potion hasn't.
    const table = findItemTable(game)!;
    const flags = (id: number) => game.eboot![table.base + id * 24 + FLAGS_FIELD]!;
    const supply = (id: number) => (flags(id) & SUPPLY_BIT) !== 0;
    const account = (id: number) => (flags(id) & ACCOUNT_ITEM_BIT) !== 0;
    assert.deepEqual([FIRST_AID_MED, RATION, POTION].map(supply), [true, true, false]);
    assert.deepEqual([MOUNTAIN_HERBS, FIRST_AID_MED, POTION].map(account), [true, false, false]);
  });
}
